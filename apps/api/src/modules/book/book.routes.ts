import {createHash, randomUUID} from "node:crypto";
import {createReadStream, createWriteStream} from "node:fs";
import {mkdir, rename, stat, unlink} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {Transform} from "node:stream";
import {pipeline} from "node:stream/promises";
import type {FastifyInstance, FastifyRequest} from "fastify";
import {z} from "zod";
import {config} from "../../core/config.js";
import {query, withTransaction, type DatabaseClient} from "../../core/database.js";
import {ApiError} from "../../core/http/api-error.js";
import {requireAuth, requirePermission, type AuthContext} from "../../core/http/auth-context.js";

const Id = z.object({id: z.uuid()});
const AuthorInput = z.object({name: z.string().trim().min(1).max(512), description: z.string().trim().max(20000).nullable().optional(), kindCode: z.enum(["PERSON", "GROUP", "ORGANIZATION"]).default("PERSON"), status: z.enum(["ACTIVE", "DRAFT", "RETIRED"]).default("ACTIVE")});
const BookInput = z.object({title: z.string().trim().min(1).max(512), description: z.string().trim().max(10000).nullable().optional(), isbn13: z.string().regex(/^[0-9]{13}$/).nullable().optional(), languageCode: z.string().trim().max(16).nullable().optional(), status: z.enum(["ACTIVE", "DRAFT"]).default("ACTIVE"), authorId: z.uuid(), coauthorIds: z.array(z.uuid()).max(19).default([])}).superRefine((value, ctx) => {
  if (value.coauthorIds.includes(value.authorId) || new Set(value.coauthorIds).size !== value.coauthorIds.length) ctx.addIssue({code: "custom", path: ["coauthorIds"], message: "Автор указан несколько раз"});
});
const List = z.object({q: z.string().trim().max(200).optional(), limit: z.coerce.number().int().min(1).max(200).default(100)});
const UploadFile = {
  ".epub": {mime: "application/epub+zip", signature: "epub"},
  ".pdf": {mime: "application/pdf", signature: "pdf"},
  ".txt": {mime: "text/plain", signature: "text"},
} as const;
type BookFile = NonNullable<Awaited<ReturnType<FastifyRequest["file"]>>>;
type BookKind = keyof typeof UploadFile;

const bookSelect = [
  "SELECT item.\"publicId\"::TEXT AS id, item.\"originalTitle\" AS title, book.\"description\", book.\"isbn13\",",
  "status.\"code\" AS status, language.\"code\" AS \"languageCode\",",
  "COALESCE((SELECT jsonb_agg(jsonb_build_object('id', contributor.\"publicId\", 'name', contributor.\"primaryName\", 'role', role.\"code\") ORDER BY credit.\"ordinal\")",
  "FROM content.\"tContentContributor\" credit JOIN content.\"tContributor\" contributor ON contributor.\"id\" = credit.\"contributorId\"",
  "JOIN content.\"tContributorRole\" role ON role.\"id\" = credit.\"contributorRoleId\"",
  "WHERE credit.\"contentId\" = item.\"id\" AND role.\"code\" IN ('AUTHOR', 'CO_AUTHOR')), '[]'::jsonb) AS authors,",
  "file.\"publicId\"::TEXT AS \"fileAssetId\", storage.\"sizeByte\" AS \"fileSize\", storage.\"contentType\" AS \"fileMime\",",
  "cover.\"publicId\"::TEXT AS \"coverAssetId\"",
  "FROM book.\"tBook\" book JOIN content.\"tContent\" item ON item.\"id\" = book.\"contentId\"",
  "JOIN content.\"tContentStatus\" status ON status.\"id\" = item.\"contentStatusId\"",
  "LEFT JOIN core.\"tLanguage\" language ON language.\"id\" = item.\"originalLanguageId\"",
  "LEFT JOIN LATERAL (SELECT asset.\"publicId\", variant.\"storageObjectId\" FROM media.\"tContentAsset\" link",
  "JOIN media.\"tContentAssetRole\" role ON role.\"id\" = link.\"contentAssetRoleId\"",
  "JOIN media.\"tAsset\" asset ON asset.\"id\" = link.\"assetId\"",
  "JOIN media.\"tAssetVariant\" variant ON variant.\"assetId\" = asset.\"id\" AND variant.\"isSource\" = TRUE",
  "WHERE link.\"contentId\" = item.\"id\" AND role.\"code\" = 'PRIMARY_BOOK' AND link.\"isPrimary\" = TRUE LIMIT 1) file ON TRUE",
  "LEFT JOIN media.\"tStorageObject\" storage ON storage.\"id\" = file.\"storageObjectId\"",
  "LEFT JOIN LATERAL (SELECT asset.\"publicId\" FROM media.\"tContentAsset\" link",
  "JOIN media.\"tContentAssetRole\" role ON role.\"id\" = link.\"contentAssetRoleId\"",
  "JOIN media.\"tAsset\" asset ON asset.\"id\" = link.\"assetId\"",
  "WHERE link.\"contentId\" = item.\"id\" AND role.\"code\" = 'COVER' AND link.\"isPrimary\" = TRUE LIMIT 1) cover ON TRUE",
  "WHERE item.\"retireDtm\" IS NULL",
].join(" ");

function field(file: BookFile, name: string) {
  const value = file.fields[name];
  return value && !Array.isArray(value) && "value" in value ? String(value.value ?? "") : "";
}
function parseFields(file: BookFile) {
  return BookInput.parse({
    title: field(file, "title"), description: field(file, "description") || null,
    isbn13: field(file, "isbn13") || null, languageCode: field(file, "languageCode") || null,
    status: field(file, "status") || "ACTIVE", authorId: field(file, "authorId"),
    coauthorIds: field(file, "coauthorIds") ? field(file, "coauthorIds").split(",") : [],
  });
}
function fileError(error: unknown): never {
  if (error instanceof Error && "code" in error && error.code === "FST_REQ_FILE_TOO_LARGE") throw new ApiError(413, "FILE_TOO_LARGE", "Файл слишком большой");
  throw error;
}
async function findBook(client: DatabaseClient, publicId: string) {
  const found = await client.query<{id: string; title: string}>(
    "SELECT item.\"id\"::TEXT AS id, item.\"originalTitle\" AS title FROM book.\"tBook\" book JOIN content.\"tContent\" item ON item.\"id\" = book.\"contentId\" WHERE item.\"publicId\" = $1 AND item.\"retireDtm\" IS NULL", [publicId]);
  if (!found.rows[0]) throw new ApiError(404, "BOOK_NOT_FOUND", "Книга не найдена");
  return found.rows[0];
}
async function setAuthors(client: DatabaseClient, contentId: string, input: z.infer<typeof BookInput>) {
  const credits = [input.authorId, ...input.coauthorIds];
  await client.query("DELETE FROM content.\"tContentContributor\" WHERE \"contentId\" = $1 AND \"contributorRoleId\" IN (SELECT \"id\" FROM content.\"tContributorRole\" WHERE \"code\" IN ('AUTHOR', 'CO_AUTHOR'))", [contentId]);
  const result = await client.query(
    "INSERT INTO content.\"tContentContributor\" (\"contentId\", \"contributorId\", \"contributorRoleId\", \"ordinal\") " +
    "SELECT $1, contributor.\"id\", role.\"id\", credit.ordinal::INTEGER FROM unnest($2::UUID[]) WITH ORDINALITY credit(publicId, ordinal) " +
    "JOIN content.\"tContributor\" contributor ON contributor.\"publicId\" = credit.publicId AND contributor.\"retireDtm\" IS NULL " +
    "JOIN book.\"tAuthor\" author ON author.\"contributorId\" = contributor.\"id\" AND (author.\"authorStatus\" = 'ACTIVE' OR ($3 = 'DRAFT' AND author.\"authorStatus\" = 'DRAFT')) " +
    "JOIN content.\"tContributorRole\" role ON role.\"code\" = CASE WHEN credit.ordinal = 1 THEN 'AUTHOR' ELSE 'CO_AUTHOR' END",
    [contentId, credits, input.status]);
  if (result.rowCount !== credits.length) throw new ApiError(400, "AUTHOR_NOT_FOUND", "Выберите действующих авторов из списка");
}
async function createBook(client: DatabaseClient, actor: AuthContext, input: z.infer<typeof BookInput>) {
  const resource = await client.query<{id: string}>("INSERT INTO core.\"tResource\" (\"resourceTypeId\") SELECT \"id\" FROM core.\"tResourceType\" WHERE \"code\" = 'content' RETURNING \"id\"::TEXT AS id");
  if (!resource.rows[0]) throw new ApiError(500, "CONTENT_RESOURCE_MISSING", "Тип ресурса content не настроен");
  const created = await client.query<{id: string; publicId: string}>(
    "INSERT INTO content.\"tContent\" (\"resourceId\", \"contentTypeId\", \"contentStatusId\", \"originalLanguageId\", \"originalTitle\", \"createByAccountId\") " +
    "SELECT $1, type.\"id\", status.\"id\", language.\"id\", $2, $3 FROM content.\"tContentType\" type CROSS JOIN content.\"tContentStatus\" status " +
    "LEFT JOIN core.\"tLanguage\" language ON language.\"code\" = $4 WHERE type.\"code\" = 'BOOK' AND status.\"code\" = $5 RETURNING \"id\"::TEXT AS id, \"publicId\"::TEXT AS \"publicId\"",
    [resource.rows[0].id, input.title, actor.accountId, input.languageCode, input.status]);
  if (!created.rows[0]) throw new ApiError(400, "BOOK_REFERENCES_MISSING", "Тип или статус книги не настроен");
  await client.query("INSERT INTO book.\"tBook\" (\"contentId\", \"description\", \"isbn13\") VALUES ($1, $2, $3)", [created.rows[0].id, input.description, input.isbn13]);
  await setAuthors(client, created.rows[0].id, input);
  return created.rows[0];
}
async function attachFile(client: DatabaseClient, actor: AuthContext, contentId: string, title: string, objectKey: string, size: number, mime: string, digest: string, filename: string, extension: string, kind: "PRIMARY_BOOK" | "COVER") {
  const object = await client.query<{id: string}>(
    "INSERT INTO media.\"tStorageObject\" (\"storageProviderId\", \"storageObjectStatusId\", \"bucketName\", \"objectKey\", \"sizeByte\", \"contentType\", \"sha256Digest\", \"verifyDtm\") " +
    "SELECT provider.\"id\", status.\"id\", 'local-data', $1, $2, $3, decode($4, 'hex'), CURRENT_TIMESTAMP FROM media.\"tStorageProvider\" provider CROSS JOIN media.\"tStorageObjectStatus\" status " +
    "WHERE provider.\"code\" = 'local-data' AND status.\"code\" = 'AVAILABLE' RETURNING \"id\"::TEXT AS id", [objectKey, size, mime, digest]);
  if (!object.rows[0]) throw new ApiError(500, "LOCAL_STORAGE_NOT_CONFIGURED", "Выполните npm run db:seed для настройки local-data");
  const asset = await client.query<{id: string; publicId: string}>(
    "INSERT INTO media.\"tAsset\" (\"assetTypeId\", \"assetStatusId\", \"title\", \"createByAccountId\", \"metadata\") " +
    "SELECT type.\"id\", status.\"id\", $1, $2, jsonb_build_object('originalFilename', $3::TEXT) FROM media.\"tAssetType\" type CROSS JOIN media.\"tAssetStatus\" status " +
    "WHERE type.\"code\" = $4 AND status.\"code\" = 'READY' RETURNING \"id\"::TEXT AS id, \"publicId\"::TEXT AS \"publicId\"",
    [title, actor.accountId, filename, kind === "COVER" ? "IMAGE" : "DOCUMENT"]);
  if (!asset.rows[0]) throw new ApiError(500, "ASSET_TYPE_MISSING", "Тип медиафайла не настроен");
  await client.query("INSERT INTO media.\"tAssetVariant\" (\"assetId\", \"storageObjectId\", \"variantCode\", \"container\", \"isSource\") VALUES ($1, $2, 'SOURCE', $3, TRUE)", [asset.rows[0].id, object.rows[0].id, extension.slice(1)]);
  await client.query("UPDATE media.\"tContentAsset\" SET \"isPrimary\" = FALSE WHERE \"contentId\" = $1 AND \"contentAssetRoleId\" = (SELECT \"id\" FROM media.\"tContentAssetRole\" WHERE \"code\" = $2)", [contentId, kind]);
  const linked = await client.query("INSERT INTO media.\"tContentAsset\" (\"contentId\", \"assetId\", \"contentAssetRoleId\", \"isPrimary\") SELECT $1, $2, \"id\", TRUE FROM media.\"tContentAssetRole\" WHERE \"code\" = $3", [contentId, asset.rows[0].id, kind]);
  if (!linked.rowCount) throw new ApiError(500, "BOOK_ASSET_ROLE_MISSING", "Роль файла книги не настроена");
}
async function storeFile(request: FastifyRequest, actor: AuthContext, bookId: string | null, kind: "book" | "cover") {
  const max = Math.min(kind === "book" ? 268_435_456 : 20_971_520, config.MEDIA_MAX_UPLOAD_BYTES);
  const file = await request.file({limits: {fileSize: max}}).catch(fileError);
  if (!file) throw new ApiError(400, "FILE_REQUIRED", "Выберите файл");
  const ext = file.filename.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  const bookPolicy = UploadFile[ext as BookKind];
  const covers: Record<string, string> = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"};
  const mime = kind === "book" ? bookPolicy?.mime : covers[ext];
  if (!mime) throw new ApiError(415, "UNSUPPORTED_FILE", kind === "book" ? "Поддерживаются EPUB, PDF и TXT" : "Поддерживаются JPG, PNG и WebP");
  const objectKey = "books/" + (kind === "book" ? "source/" : "covers/") + randomUUID() + ext;
  const root = resolve(config.MEDIA_STORAGE_ROOT);
  const target = resolve(root, objectKey);
  const temporary = target + ".part";
  await mkdir(dirname(target), {recursive: true});
  let size = 0;
  let prefix = Buffer.alloc(0);
  const hash = createHash("sha256");
  const observer = new Transform({transform(chunk: Buffer, _encoding, done) {
    size += chunk.length; hash.update(chunk);
    if (prefix.length < 128) prefix = Buffer.concat([prefix, chunk.subarray(0, 128 - prefix.length)]);
    done(null, chunk);
  }});
  try {
    await pipeline(file.file, observer, createWriteStream(temporary, {flags: "wx", mode: 0o640}));
    if (file.file.truncated) throw new ApiError(413, "FILE_TOO_LARGE", "Файл слишком большой");
    if (!size) throw new ApiError(400, "EMPTY_FILE", "Пустой файл нельзя загрузить");
    if (kind === "book") {
      const valid = ext === ".pdf" ? prefix.subarray(0, 5).toString() === "%PDF-" : ext === ".epub" ? prefix.subarray(0, 4).toString("hex") === "504b0304" : !prefix.includes(0);
      if (!valid) throw new ApiError(415, "INVALID_FILE", "Содержимое файла не соответствует выбранному формату");
    } else if (ext === ".png" ? prefix.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" : ext === ".webp" ? prefix.subarray(0, 4).toString() !== "RIFF" : prefix.subarray(0, 3).toString("hex") !== "ffd8ff") {
      throw new ApiError(415, "INVALID_FILE", "Содержимое обложки не соответствует формату");
    }
    const input = bookId ? null : parseFields(file);
    await rename(temporary, target);
    return await withTransaction(async (client) => {
      const content = input ? await createBook(client, actor, input) : await findBook(client, bookId!);
      await attachFile(client, actor, content.id, input?.title ?? ("title" in content ? content.title : ""), objectKey, size, mime, hash.digest("hex"), file.filename, ext, kind === "book" ? "PRIMARY_BOOK" : "COVER");
      return {id: "publicId" in content ? content.publicId : bookId, objectKey, sizeByte: size};
    });
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    await unlink(target).catch(() => undefined);
    fileError(error);
  }
}

export async function registerBookRoutes(app: FastifyInstance) {
  app.get("/api/v1/books", async (request) => {
    const filters = List.parse(request.query);
    const result = await query(bookSelect + " AND status.\"code\" = 'ACTIVE' AND file.\"publicId\" IS NOT NULL AND ($1::TEXT IS NULL OR item.\"originalTitle\" ILIKE '%' || $1 || '%') ORDER BY item.\"createDtm\" DESC LIMIT $2", [filters.q ?? null, filters.limit]);
    return {items: result.rows};
  });
  app.get("/api/v1/books/authors", async (request) => {
    await requireAuth(request);
    const result = await query<{
      id: string; name: string; description: string | null; kind: string; hasPhoto: boolean;
      bookCount: number; primaryBookCount: number; coauthorBookCount: number;
    }>(
      "SELECT contributor.\"publicId\"::TEXT AS id, contributor.\"primaryName\" AS name, contributor.\"description\", kind.\"code\" AS kind, (contributor.\"metadata\" ? 'photoObjectKey') AS \"hasPhoto\", " +
      "COUNT(DISTINCT item.\"id\")::INTEGER AS \"bookCount\", " +
      "COUNT(DISTINCT item.\"id\") FILTER (WHERE role.\"code\" = 'AUTHOR')::INTEGER AS \"primaryBookCount\", " +
      "COUNT(DISTINCT item.\"id\") FILTER (WHERE role.\"code\" = 'CO_AUTHOR')::INTEGER AS \"coauthorBookCount\" " +
      "FROM book.\"tAuthor\" author JOIN content.\"tContributor\" contributor ON contributor.\"id\" = author.\"contributorId\" " +
      "JOIN content.\"tContributorKind\" kind ON kind.\"id\" = contributor.\"contributorKindId\" " +
      "JOIN content.\"tContentContributor\" credit ON credit.\"contributorId\" = contributor.\"id\" " +
      "JOIN content.\"tContributorRole\" role ON role.\"id\" = credit.\"contributorRoleId\" AND role.\"code\" IN ('AUTHOR', 'CO_AUTHOR') " +
      "JOIN book.\"tBook\" book ON book.\"contentId\" = credit.\"contentId\" " +
      "JOIN content.\"tContent\" item ON item.\"id\" = book.\"contentId\" AND item.\"retireDtm\" IS NULL " +
      "JOIN content.\"tContentStatus\" status ON status.\"id\" = item.\"contentStatusId\" AND status.\"code\" = 'ACTIVE' " +
      "WHERE author.\"authorStatus\" = 'ACTIVE' AND contributor.\"retireDtm\" IS NULL " +
      "AND EXISTS (SELECT 1 FROM media.\"tContentAsset\" link " +
      "JOIN media.\"tContentAssetRole\" assetRole ON assetRole.\"id\" = link.\"contentAssetRoleId\" AND assetRole.\"code\" = 'PRIMARY_BOOK' " +
      "JOIN media.\"tAssetVariant\" variant ON variant.\"assetId\" = link.\"assetId\" AND variant.\"isSource\" = TRUE " +
      "WHERE link.\"contentId\" = item.\"id\" AND link.\"isPrimary\" = TRUE) " +
      "GROUP BY contributor.\"id\", kind.\"code\" ORDER BY contributor.\"primaryName\", contributor.\"id\"",
    );
    return {items: result.rows};
  });
  app.get("/api/v1/books/authors/:id", async (request) => {
    await requireAuth(request);
    const {id} = Id.parse(request.params);
    const author = await query<{id: string; name: string; description: string | null; kind: string; hasPhoto: boolean}>(
      "SELECT contributor.\"publicId\"::TEXT AS id, contributor.\"primaryName\" AS name, contributor.\"description\", kind.\"code\" AS kind, (contributor.\"metadata\" ? 'photoObjectKey') AS \"hasPhoto\" " +
      "FROM book.\"tAuthor\" author JOIN content.\"tContributor\" contributor ON contributor.\"id\" = author.\"contributorId\" " +
      "JOIN content.\"tContributorKind\" kind ON kind.\"id\" = contributor.\"contributorKindId\" " +
      "WHERE contributor.\"publicId\" = $1 AND contributor.\"retireDtm\" IS NULL AND author.\"authorStatus\" = 'ACTIVE'", [id]);
    if (!author.rows[0]) throw new ApiError(404, "AUTHOR_NOT_FOUND", "Автор не найден");
    const books = await query(bookSelect +
      " AND status.\"code\" = 'ACTIVE' AND file.\"publicId\" IS NOT NULL " +
      "AND EXISTS (SELECT 1 FROM content.\"tContentContributor\" credit JOIN content.\"tContributor\" contributor ON contributor.\"id\" = credit.\"contributorId\" " +
      "JOIN content.\"tContributorRole\" role ON role.\"id\" = credit.\"contributorRoleId\" AND role.\"code\" IN ('AUTHOR', 'CO_AUTHOR') " +
      "WHERE credit.\"contentId\" = item.\"id\" AND contributor.\"publicId\" = $1) ORDER BY item.\"createDtm\" DESC", [id]);
    if (!books.rows.length) throw new ApiError(404, "AUTHOR_NOT_FOUND", "Автор пока не представлен в каталоге");
    return {...author.rows[0], books: books.rows};
  });
  app.get("/api/v1/books/authors/:id/photo", async (request, reply) => {
    await requireAuth(request);
    const {id} = Id.parse(request.params);
    const found = await query<{objectKey: string; mime: string}>(
      "SELECT contributor.\"metadata\"->>'photoObjectKey' AS \"objectKey\", contributor.\"metadata\"->>'photoMime' AS mime " +
      "FROM book.\"tAuthor\" author JOIN content.\"tContributor\" contributor ON contributor.\"id\" = author.\"contributorId\" " +
      "WHERE contributor.\"publicId\" = $1 AND contributor.\"retireDtm\" IS NULL AND author.\"authorStatus\" = 'ACTIVE'", [id]);
    const photo = found.rows[0];
    if (!photo?.objectKey || !["image/jpeg", "image/png", "image/webp"].includes(photo.mime)) throw new ApiError(404, "AUTHOR_PHOTO_NOT_FOUND", "Фото автора не найдено");
    const root = resolve(config.MEDIA_STORAGE_ROOT);
    const path = resolve(root, photo.objectKey);
    if (!path.startsWith(root + "/books/authors/")) throw new ApiError(500, "INVALID_STORAGE_PATH", "Некорректный путь фото");
    const details = await stat(path);
    return reply.header("Content-Type", photo.mime).header("Content-Length", details.size)
      .header("Cache-Control", "private, max-age=3600").header("X-Content-Type-Options", "nosniff").send(createReadStream(path));
  });
  app.get("/api/v1/books/:id", async (request) => {
    await requireAuth(request);
    const {id} = Id.parse(request.params);
    const result = await query(bookSelect + " AND item.\"publicId\" = $1 AND status.\"code\" = 'ACTIVE' AND file.\"publicId\" IS NOT NULL", [id]);
    if (!result.rows[0]) throw new ApiError(404, "BOOK_NOT_FOUND", "Книга не найдена");
    return result.rows[0];
  });
  app.get("/api/v1/books/:id/file", async (request, reply) => {
    await requireAuth(request);
    const {id} = Id.parse(request.params);
    const {download} = z.object({download: z.stringbool().optional()}).parse(request.query);
    const result = await query<{objectKey: string; mime: string}>(
      "SELECT storage.\"objectKey\" AS \"objectKey\", storage.\"contentType\" AS mime FROM book.\"tBook\" book " +
      "JOIN content.\"tContent\" item ON item.\"id\" = book.\"contentId\" JOIN content.\"tContentStatus\" status ON status.\"id\" = item.\"contentStatusId\" " +
      "JOIN media.\"tContentAsset\" link ON link.\"contentId\" = item.\"id\" AND link.\"isPrimary\" = TRUE " +
      "JOIN media.\"tContentAssetRole\" role ON role.\"id\" = link.\"contentAssetRoleId\" AND role.\"code\" = 'PRIMARY_BOOK' " +
      "JOIN media.\"tAssetVariant\" variant ON variant.\"assetId\" = link.\"assetId\" AND variant.\"isSource\" = TRUE " +
      "JOIN media.\"tStorageObject\" storage ON storage.\"id\" = variant.\"storageObjectId\" " +
      "WHERE item.\"publicId\" = $1 AND item.\"retireDtm\" IS NULL AND status.\"code\" = 'ACTIVE' LIMIT 1", [id]);
    const file = result.rows[0];
    if (!file) throw new ApiError(404, "BOOK_FILE_NOT_FOUND", "Файл книги не найден");
    const root = resolve(config.MEDIA_STORAGE_ROOT);
    const path = resolve(root, file.objectKey);
    if (!path.startsWith(root + "/books/source/")) throw new ApiError(500, "INVALID_STORAGE_PATH", "Некорректный путь книги");
    const details = await stat(path);
    const ext = file.objectKey.match(/\.[a-z0-9]+$/)?.[0] ?? "";
    return reply.header("Content-Type", file.mime)
      .header("Content-Length", details.size)
      .header("Content-Disposition", (download ? "attachment" : "inline") + "; filename=\"book-" + id + ext + "\"")
      .header("Cache-Control", "private, no-store")
      .header("X-Content-Type-Options", "nosniff")
      .send(createReadStream(path));
  });
  app.get("/api/v1/books/:id/cover", async (request, reply) => {
    await requireAuth(request);
    const {id} = Id.parse(request.params);
    const result = await query<{objectKey: string; mime: string}>(
      "SELECT storage.\"objectKey\" AS \"objectKey\", storage.\"contentType\" AS mime FROM book.\"tBook\" book " +
      "JOIN content.\"tContent\" item ON item.\"id\" = book.\"contentId\" JOIN content.\"tContentStatus\" status ON status.\"id\" = item.\"contentStatusId\" " +
      "JOIN media.\"tContentAsset\" link ON link.\"contentId\" = item.\"id\" AND link.\"isPrimary\" = TRUE " +
      "JOIN media.\"tContentAssetRole\" role ON role.\"id\" = link.\"contentAssetRoleId\" AND role.\"code\" = 'COVER' " +
      "JOIN media.\"tAssetVariant\" variant ON variant.\"assetId\" = link.\"assetId\" AND variant.\"isSource\" = TRUE " +
      "JOIN media.\"tStorageObject\" storage ON storage.\"id\" = variant.\"storageObjectId\" " +
      "WHERE item.\"publicId\" = $1 AND item.\"retireDtm\" IS NULL AND status.\"code\" = 'ACTIVE' LIMIT 1", [id]);
    const cover = result.rows[0];
    if (!cover) throw new ApiError(404, "BOOK_COVER_NOT_FOUND", "Обложка книги не найдена");
    const root = resolve(config.MEDIA_STORAGE_ROOT);
    const path = resolve(root, cover.objectKey);
    if (!path.startsWith(root + "/books/covers/")) throw new ApiError(500, "INVALID_STORAGE_PATH", "Некорректный путь обложки");
    const details = await stat(path);
    return reply.header("Content-Type", cover.mime).header("Content-Length", details.size)
      .header("Cache-Control", "private, max-age=3600")
      .header("X-Content-Type-Options", "nosniff").send(createReadStream(path));
  });
  app.get("/api/v1/admin/books/references", async (request) => {
    await requirePermission(request, "content.submit");
    const languages = await query("SELECT \"code\", \"name\" FROM core.\"tLanguage\" WHERE \"isActive\" = TRUE ORDER BY \"name\"");
    return {languages: languages.rows};
  });
  app.get("/api/v1/admin/books/authors", async (request) => {
    await requirePermission(request, "content.submit");
    const {q, limit} = List.parse(request.query);
    const result = await query(
      "SELECT contributor.\"publicId\"::TEXT AS id, contributor.\"primaryName\" AS name, contributor.\"description\", kind.\"code\" AS kind, author.\"authorStatus\" AS status, (contributor.\"metadata\" ? 'photoObjectKey') AS \"hasPhoto\", COUNT(DISTINCT credit.\"contentId\")::INTEGER AS \"bookCount\" FROM book.\"tAuthor\" author " +
      "JOIN content.\"tContributor\" contributor ON contributor.\"id\" = author.\"contributorId\" JOIN content.\"tContributorKind\" kind ON kind.\"id\" = contributor.\"contributorKindId\" " +
      "LEFT JOIN content.\"tContentContributor\" credit ON credit.\"contributorId\" = contributor.\"id\" WHERE contributor.\"retireDtm\" IS NULL AND ($1::TEXT IS NULL OR contributor.\"primaryName\" ILIKE '%' || $1 || '%') " +
      "GROUP BY contributor.\"id\", kind.\"code\", author.\"authorStatus\" ORDER BY contributor.\"primaryName\" LIMIT $2", [q ?? null, limit]);
    return {items: result.rows};
  });
  app.post("/api/v1/admin/books/authors", async (request, reply) => {
    const actor = await requirePermission(request, "content.submit");
    const input = AuthorInput.parse(request.body);
    const result = await withTransaction(async (client) => {
      const resource = await client.query<{id: string}>("INSERT INTO core.\"tResource\" (\"resourceTypeId\") SELECT \"id\" FROM core.\"tResourceType\" WHERE \"code\" = 'contributor' RETURNING \"id\"::TEXT AS id");
      const created = await client.query<{id: string; publicId: string}>(
        "INSERT INTO content.\"tContributor\" (\"resourceId\", \"contributorKindId\", \"primaryName\", \"normalizedName\", \"description\", \"createByAccountId\") " +
        "SELECT $1, kind.\"id\", $2, $3, $4, $5 FROM content.\"tContributorKind\" kind WHERE kind.\"code\" = $6 RETURNING \"id\"::TEXT AS id, \"publicId\"::TEXT AS \"publicId\"",
        [resource.rows[0]?.id, input.name, input.name.toLocaleLowerCase("ru-RU"), input.description ?? null, actor.accountId, input.kindCode]);
      if (!created.rows[0]) throw new ApiError(400, "AUTHOR_KIND_MISSING", "Тип автора не настроен");
      await client.query("INSERT INTO book.\"tAuthor\" (\"contributorId\", \"authorStatus\") VALUES ($1, $2)", [created.rows[0].id, input.status]);
      return {id: created.rows[0].publicId};
    });
    return reply.status(201).send(result);
  });
  app.patch("/api/v1/admin/books/authors/:id", async (request) => {
    await requirePermission(request, "content.submit");
    const {id} = Id.parse(request.params); const input = AuthorInput.parse(request.body);
    await withTransaction(async (client) => {
      const updated = await client.query<{id: string}>(
        "UPDATE content.\"tContributor\" contributor SET \"contributorKindId\" = kind.\"id\", \"primaryName\" = $2, \"normalizedName\" = $3, \"description\" = $4, \"updateDtm\" = CURRENT_TIMESTAMP " +
        "FROM content.\"tContributorKind\" kind, book.\"tAuthor\" author WHERE contributor.\"publicId\" = $1 AND author.\"contributorId\" = contributor.\"id\" AND kind.\"code\" = $5 RETURNING contributor.\"id\"::TEXT AS id",
        [id, input.name, input.name.toLocaleLowerCase("ru-RU"), input.description ?? null, input.kindCode]);
      if (!updated.rows[0]) throw new ApiError(404, "AUTHOR_NOT_FOUND", "Автор не найден");
      await client.query("UPDATE book.\"tAuthor\" SET \"authorStatus\" = $2 WHERE \"contributorId\" = $1", [updated.rows[0].id, input.status]);
    });
    return {ok: true};
  });
  app.post("/api/v1/admin/books/authors/:id/photo", async (request, reply) => {
    await requirePermission(request, "content.submit");
    const {id} = Id.parse(request.params);
    const existing = await query<{objectKey: string | null}>(
      "SELECT contributor.\"metadata\"->>'photoObjectKey' AS \"objectKey\" FROM book.\"tAuthor\" author " +
      "JOIN content.\"tContributor\" contributor ON contributor.\"id\" = author.\"contributorId\" " +
      "WHERE contributor.\"publicId\" = $1 AND contributor.\"retireDtm\" IS NULL", [id]);
    if (!existing.rows[0]) throw new ApiError(404, "AUTHOR_NOT_FOUND", "Автор не найден");
    const file = await request.file({limits: {fileSize: Math.min(10_485_760, config.MEDIA_MAX_UPLOAD_BYTES)}}).catch(fileError);
    if (!file) throw new ApiError(400, "FILE_REQUIRED", "Выберите фото автора");
    const ext = file.filename.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
    const mime = ({".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"} as Record<string, string>)[ext];
    if (!mime) throw new ApiError(415, "UNSUPPORTED_FILE", "Поддерживаются JPG, PNG и WebP");
    const objectKey = `books/authors/${randomUUID()}${ext}`;
    const root = resolve(config.MEDIA_STORAGE_ROOT);
    const target = resolve(root, objectKey);
    const temporary = target + ".part";
    await mkdir(dirname(target), {recursive: true});
    let size = 0;
    let prefix = Buffer.alloc(0);
    try {
      await pipeline(file.file, new Transform({transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (prefix.length < 16) prefix = Buffer.concat([prefix, chunk.subarray(0, 16 - prefix.length)]);
        done(null, chunk);
      }}), createWriteStream(temporary, {flags: "wx", mode: 0o640}));
      if (file.file.truncated) throw new ApiError(413, "FILE_TOO_LARGE", "Фото слишком большое");
      if (!size) throw new ApiError(400, "EMPTY_FILE", "Пустой файл нельзя загрузить");
      const valid = ext === ".png" ? prefix.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" : ext === ".webp" ? prefix.subarray(0, 4).toString() === "RIFF" && prefix.subarray(8, 12).toString() === "WEBP" : prefix.subarray(0, 3).toString("hex") === "ffd8ff";
      if (!valid) throw new ApiError(415, "INVALID_FILE", "Содержимое фото не соответствует формату");
      await rename(temporary, target);
      await query("UPDATE content.\"tContributor\" SET \"metadata\" = \"metadata\" || jsonb_build_object('photoObjectKey', $2::TEXT, 'photoMime', $3::TEXT), \"updateDtm\" = CURRENT_TIMESTAMP WHERE \"publicId\" = $1", [id, objectKey, mime]);
      const oldKey = existing.rows[0].objectKey;
      if (oldKey?.startsWith("books/authors/") && resolve(root, oldKey).startsWith(root + "/books/authors/")) await unlink(resolve(root, oldKey)).catch(() => undefined);
      return reply.status(201).send({ok: true});
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      await unlink(target).catch(() => undefined);
      fileError(error);
    }
  });
  app.get("/api/v1/admin/books", async (request) => {
    await requirePermission(request, "content.submit");
    const {q, limit} = List.parse(request.query);
    const result = await query(bookSelect + " AND ($1::TEXT IS NULL OR item.\"originalTitle\" ILIKE '%' || $1 || '%') ORDER BY item.\"createDtm\" DESC LIMIT $2", [q ?? null, limit]);
    return {items: result.rows};
  });
  app.post("/api/v1/admin/books/upload", async (request, reply) => {
    const actor = await requirePermission(request, "content.submit");
    return reply.status(201).send(await storeFile(request, actor, null, "book"));
  });
  app.patch("/api/v1/admin/books/:id", async (request) => {
    await requirePermission(request, "content.submit");
    const {id} = Id.parse(request.params); const input = BookInput.parse(request.body);
    await withTransaction(async (client) => {
      const content = await findBook(client, id);
      const updated = await client.query(
        "UPDATE content.\"tContent\" item SET \"originalTitle\" = $2, \"contentStatusId\" = status.\"id\", \"originalLanguageId\" = language.\"id\", \"updateDtm\" = CURRENT_TIMESTAMP " +
        "FROM content.\"tContentStatus\" status LEFT JOIN core.\"tLanguage\" language ON language.\"code\" = $3 WHERE item.\"id\" = $1 AND status.\"code\" = $4",
        [content.id, input.title, input.languageCode, input.status]);
      if (!updated.rowCount) throw new ApiError(400, "BOOK_STATUS_MISSING", "Статус книги не настроен");
      await client.query("UPDATE book.\"tBook\" SET \"description\" = $2, \"isbn13\" = $3 WHERE \"contentId\" = $1", [content.id, input.description, input.isbn13]);
      await setAuthors(client, content.id, input);
    });
    return {ok: true};
  });
  app.post("/api/v1/admin/books/:id/file", async (request, reply) => {
    const actor = await requirePermission(request, "content.submit");
    const {id} = Id.parse(request.params);
    return reply.status(201).send(await storeFile(request, actor, id, "book"));
  });
  app.post("/api/v1/admin/books/:id/cover", async (request, reply) => {
    const actor = await requirePermission(request, "content.submit");
    const {id} = Id.parse(request.params);
    return reply.status(201).send(await storeFile(request, actor, id, "cover"));
  });
  app.get("/api/v1/admin/books/:id/file", async (request, reply) => {
    await requirePermission(request, "content.submit");
    const {id} = Id.parse(request.params);
    const result = await query<{objectKey: string; title: string; mime: string}>(
      "SELECT storage.\"objectKey\" AS \"objectKey\", item.\"originalTitle\" AS title, storage.\"contentType\" AS mime FROM book.\"tBook\" book " +
      "JOIN content.\"tContent\" item ON item.\"id\" = book.\"contentId\" JOIN media.\"tContentAsset\" link ON link.\"contentId\" = item.\"id\" AND link.\"isPrimary\" = TRUE " +
      "JOIN media.\"tContentAssetRole\" role ON role.\"id\" = link.\"contentAssetRoleId\" AND role.\"code\" = 'PRIMARY_BOOK' " +
      "JOIN media.\"tAssetVariant\" variant ON variant.\"assetId\" = link.\"assetId\" AND variant.\"isSource\" = TRUE JOIN media.\"tStorageObject\" storage ON storage.\"id\" = variant.\"storageObjectId\" " +
      "WHERE item.\"publicId\" = $1 AND item.\"retireDtm\" IS NULL", [id]);
    const file = result.rows[0];
    if (!file) throw new ApiError(404, "BOOK_FILE_NOT_FOUND", "Файл книги не найден");
    const root = resolve(config.MEDIA_STORAGE_ROOT);
    const path = resolve(root, file.objectKey);
    if (!path.startsWith(root + "/books/")) throw new ApiError(500, "INVALID_STORAGE_PATH", "Некорректный путь книги");
    await stat(path);
    const ext = file.objectKey.match(/\.[a-z0-9]+$/)?.[0] ?? "";
    return reply.header("Content-Type", file.mime).header("Content-Disposition", "attachment; filename=\"book-" + id + ext + "\"").header("X-Content-Type-Options", "nosniff").send(createReadStream(path));
  });
}
