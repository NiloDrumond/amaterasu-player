// The app is a static SPA: there is no server to render against, and nothing
// is prerenderable because every route's data comes from an authenticated API
// call made by the viewer.
//
// The boot placeholder's removal depends on this root layout having no `load`
// function: SvelteKit's `load_root_error_page` mounts the root layout on error
// pages, which is why the placeholder is always removed. If a root `load` is
// ever added and it throws, nothing renders and the opaque placeholder covers
// the viewport.
export const ssr = false;
export const prerender = false;
