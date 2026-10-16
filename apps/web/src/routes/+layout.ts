// The app is a static SPA: there is no server to render against, and nothing
// is prerenderable because every route's data comes from an authenticated API
// call made by the viewer.
export const ssr = false;
export const prerender = false;
