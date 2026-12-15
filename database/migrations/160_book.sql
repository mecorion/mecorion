BEGIN;

CREATE SCHEMA IF NOT EXISTS book;
COMMENT ON SCHEMA book IS 'Книги и авторы поверх общего каталога Mecorion.';

CREATE TABLE book."tAuthor" (
    "contributorId" BIGINT NOT NULL,
    "authorStatus" VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
    "createDtm" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updateDtm" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pkBookAuthor" PRIMARY KEY ("contributorId"),
    CONSTRAINT "fkBookAuthorContributor" FOREIGN KEY ("contributorId") REFERENCES content."tContributor" ("id"),
    CONSTRAINT "ckBookAuthorStatus" CHECK ("authorStatus" IN ('DRAFT', 'ACTIVE', 'RETIRED'))
);

CREATE TABLE book."tBook" (
    "contentId" BIGINT NOT NULL,
    "description" TEXT NULL,
    "isbn13" VARCHAR(13) NULL,
    "createDtm" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updateDtm" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pkBook" PRIMARY KEY ("contentId"),
    CONSTRAINT "fkBookContent" FOREIGN KEY ("contentId") REFERENCES content."tContent" ("id"),
    CONSTRAINT "ckBookIsbn" CHECK ("isbn13" IS NULL OR "isbn13" ~ '^[0-9]{13}$')
);
CREATE TRIGGER "trgBookContentType" BEFORE INSERT OR UPDATE ON book."tBook"
FOR EACH ROW EXECUTE FUNCTION content."fncValidateContentType"('BOOK');
CREATE TRIGGER "trgBookUpdateDtm" BEFORE UPDATE ON book."tBook"
FOR EACH ROW EXECUTE FUNCTION core."fncSetUpdateDtm"();
CREATE TRIGGER "trgBookAuthorUpdateDtm" BEFORE UPDATE ON book."tAuthor"
FOR EACH ROW EXECUTE FUNCTION core."fncSetUpdateDtm"();

INSERT INTO content."tContributorRole" ("code", "name") VALUES
    ('AUTHOR', 'Автор книги'),
    ('CO_AUTHOR', 'Соавтор книги')
ON CONFLICT ("code") DO UPDATE SET "name" = EXCLUDED."name", "isActive" = TRUE;

INSERT INTO media."tContentAssetRole" ("code", "name") VALUES
    ('PRIMARY_BOOK', 'Файл книги')
ON CONFLICT ("code") DO UPDATE SET "name" = EXCLUDED."name";

COMMIT;
