export default defineNuxtRouteMiddleware(async (to) => {
  if (!import.meta.client) return;
  if (to.path === "/dashboard") return navigateTo("/");
  if (to.path === "/sign-in" || to.path === "/forbidden") return;

  const auth = useAdminAuth();
  let access: Awaited<ReturnType<typeof auth.validateAccess>>;
  try {
    access = await auth.validateAccess();
  } catch {
    return navigateTo({path: "/sign-in", query: {redirect: to.fullPath, api: "unavailable"}});
  }

  if (access === "unauthenticated") {
    return navigateTo({path: "/sign-in", query: {redirect: to.fullPath}});
  }
  if (access === "forbidden") return navigateTo("/forbidden");
});
