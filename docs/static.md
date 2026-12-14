# Static viewer

The complete demo lives in `frontend/dist/` after a production build. Local use needs no deployment.

```sh
npm --prefix frontend ci --ignore-scripts --no-audit --no-fund
npm --prefix frontend run build
npm --prefix frontend run preview -- --port 4173 --strictPort
```

Open [the loopback preview](http://127.0.0.1:4173/). The application uses relative URLs, local fonts and a fixed recording catalog. Serve it over HTTP. Browser fetch restrictions can block direct `file://` use. A fresh page load needs access to its static origin. After the reports have loaded, switching scenarios uses only in-memory data. No service worker stores private reports.

## Optional hosting reference

Only the static viewer is suitable for hosting. Keep the Python viewer on loopback.

1. Verify the demo with `uv run python scripts/record_demo.py --check`. Check that `frontend/dist/data/` contains only the Resonance catalog and its five listed recordings. Exclude private reports and workspaces.
2. For [GitHub Pages from a branch](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site), the contents of `frontend/dist/` belong at the root of a dedicated Pages branch, with an empty `.nojekyll`. The Pages setting is **Deploy from a branch**, that branch and **/(root)**. Relative asset URLs also work under a repository subpath.
3. Alternatively, [Cloudflare Pages Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) accepts the built folder or an archive with `index.html` at the root. No build process or server function is needed on the host.
4. Use HTTPS and serve JavaScript, CSS and fonts with their usual MIME types. Leave `.json.gz` intact as gzip files. The viewer verifies compressed bytes when Web Crypto is available and handles an already-decoded response as JSON. Avoid long-lived caches on the catalog, reports and HTML. Asset filenames are content-hashed.
5. Smoke-test a clean page load, select NumPy, switch the browser offline and try both NumPy recordings. A refresh while disconnected is outside this static viewer’s guarantees.

The local Python server serves the same UI with either recorded data or a private in-memory report. Its random loopback URL is for the current machine only.
