import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { log } from "node:console";
import process from "node:process";

const verifier = new URL("./verify-site-health.mjs", import.meta.url);
const root = await mkdtemp(join(tmpdir(), "go-for-launch-site-health-"));
const site = "https://www.example.com";
const description = "This page gives visitors a clear and specific summary of the public information, services, and next steps available here.";

function html({ route, title, body, pageDescription = description, canonical = `${site}${route}`, robots = "" }) {
  return `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="${pageDescription}">${robots}<link rel="canonical" href="${canonical}"></head><body>${body}</body></html>`;
}

async function page(directory, route, content) {
  const path = route === "/" ? join(directory, "index.html") : join(directory, route, "index.html");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

async function fixture(name) {
  const directory = join(root, name);
  await mkdir(join(directory, "assets"), { recursive: true });
  return directory;
}

function verify(directory, output) {
  return spawnSync(process.execPath, [
    verifier.pathname,
    `--dir=${directory}`,
    `--site=${site}`,
    `--output=${output}`,
    "--trailing-slash=always"
  ], { encoding: "utf8" });
}

function verifyWithConfig(config) {
  return spawnSync(process.execPath, [verifier.pathname, `--config=${config}`], { encoding: "utf8" });
}

async function runtimeImageServer({ source = "fixture-transform" } = {}) {
  const serverScript = join(root, "runtime-image-server.mjs");
  await writeFile(serverScript, `
    import { createServer } from "node:http";
    const server = createServer((request, response) => {
      if (request.url?.startsWith("/runtime/")) {
        response.writeHead(200, {
          "content-type": "image/avif",
          "content-length": "1000",
          "x-image-source": ${JSON.stringify(source)}
        });
        response.end(request.method === "HEAD" ? undefined : Buffer.alloc(1000));
        return;
      }
      response.writeHead(404, { "content-type": "text/plain" });
      response.end();
    });
    server.listen(0, "127.0.0.1", () => console.log(server.address().port));
  `);
  const child = spawn(process.execPath, [serverScript], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((resolvePort, reject) => {
    child.once("error", reject);
    child.stdout.once("data", (chunk) => resolvePort(Number(String(chunk).trim())));
  });
  return { child, url: `http://127.0.0.1:${port}` };
}

const valid = await fixture("valid");
await writeFile(join(valid, "assets", "content.webp"), Buffer.alloc(1_000));
await writeFile(join(valid, "assets", "background.webp"), Buffer.alloc(1_000));
await writeFile(join(valid, "styles.css"), ".hero { background-image: url('/assets/background.webp'); }");
await writeFile(join(valid, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${site}/sitemap.xml\n`);
await page(valid, "/", html({
  route: "/",
  title: "Example Public Information",
  body: '<h1>Home</h1><a href="/about/">About</a><a href="/encoded-%d1%8f/">Encoded route</a><a href="/about" rel="nofollow ugc noopener">Legacy visitor link</a><img src="/assets/content.webp" alt="Public information" width="800" height="450">'
}));
await page(valid, "/about/", html({
  route: "/about/",
  title: "About the Example Service",
  pageDescription: "Learn how this example service provides dependable public information, accessible digital tools, and clear ways to contact the responsible team.",
  body: '<h1>About</h1><a href="/">Home</a>'
}));
await page(valid, "/encoded-%d1%8f/", html({
  route: "/encoded-%d1%8f/",
  title: "Encoded Public Information Route",
  pageDescription: "This encoded route confirms that links and generated folders use the same normalized route identity during complete site-health verification.",
  body: '<h1>Encoded route</h1><a href="/">Home</a>'
}));
const validOutput = join(root, "valid-report.json");
const validResult = verify(valid, validOutput);
if (validResult.status !== 0) throw new Error(`Valid site-health fixture failed:\n${validResult.stdout}${validResult.stderr}`);
const validReport = JSON.parse(await readFile(validOutput, "utf8"));
if (validReport.counts.errors !== 0 || validReport.counts.indexablePages !== 3) throw new Error("Valid site-health report has incorrect counts.");

const scoped = await fixture("scoped");
await mkdir(join(scoped, "generated", "social"), { recursive: true });
await writeFile(join(scoped, "generated", "social", "home.png"), Buffer.alloc(150_000));
await writeFile(join(scoped, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${site}/sitemap.xml\n`);
await page(scoped, "/", html({
  route: "/",
  title: "Scoped Image Budget",
  body: '<h1>Home</h1><meta property="og:image" content="/generated/social/home.png">'
}));
const scopedConfig = join(root, "scoped.config.mjs");
await writeFile(scopedConfig, `export default ${JSON.stringify({
  outputDirectory: scoped,
  site,
  output: join(root, "scoped-report.json"),
  sitemapUrl: `${site}/sitemap.xml`,
  maximumImageBytes: 100_000,
  imageByteLimits: [{ pattern: "/generated/social/*", maximumBytes: 180_000 }]
})};\n`);
const scopedResult = verifyWithConfig(scopedConfig);
if (scopedResult.status !== 0) throw new Error(`Scoped social-card budget failed:\n${scopedResult.stdout}${scopedResult.stderr}`);

const runtimeServer = await runtimeImageServer();
const runtime = await fixture("runtime");
await writeFile(join(runtime, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${site}/sitemap.xml\n`);
await page(runtime, "/", html({
  route: "/",
  title: "Runtime Image Delivery",
  body: '<h1>Home</h1><img src="/runtime/first.avif" alt="First"><img src="/runtime/second.avif" alt="Second"><img src="/runtime/third.avif" alt="Third">'
}));
const runtimeConfig = join(root, "runtime.config.mjs");
const runtimeReport = join(root, "runtime-report.json");
await writeFile(runtimeConfig, `export default ${JSON.stringify({
  outputDirectory: runtime,
  site,
  output: runtimeReport,
  sitemapUrl: `${site}/sitemap.xml`,
  runtimeImagePrefixes: ["/runtime/*"],
  runtimeImageBaseUrl: runtimeServer.url,
  runtimeImageRequiredHeaders: { "x-image-source": "fixture-transform" },
  runtimeImageMaximumChecks: 1
})};\n`);
const runtimeResult = verifyWithConfig(runtimeConfig);
if (runtimeResult.status !== 0) throw new Error(`Runtime image verification failed:\n${runtimeResult.stdout}${runtimeResult.stderr}`);
const runtimeEvidence = JSON.parse(await readFile(runtimeReport, "utf8"));
if (
  runtimeEvidence.counts.referencedLocalImages !== 0 ||
  runtimeEvidence.counts.referencedRuntimeImages !== 3 ||
  runtimeEvidence.counts.selectedRuntimeImages !== 1 ||
  runtimeEvidence.counts.verifiedRuntimeImages !== 1
) {
  throw new Error("Runtime image report has incorrect counts.");
}
runtimeServer.child.kill();

const runtimeInventoryConfig = join(root, "runtime-inventory.config.mjs");
const runtimeInventoryReport = join(root, "runtime-inventory-report.json");
await writeFile(runtimeInventoryConfig, `export default ${JSON.stringify({
  outputDirectory: runtime,
  site,
  output: runtimeInventoryReport,
  sitemapUrl: `${site}/sitemap.xml`,
  runtimeImagePrefixes: ["/runtime/*"],
  runtimeImageBaseUrl: "http://127.0.0.1:1",
  runtimeImageInventoryOnly: true,
  runtimeImageMaximumChecks: 2
})};\n`);
const runtimeInventoryResult = verifyWithConfig(runtimeInventoryConfig);
if (runtimeInventoryResult.status !== 0) {
  throw new Error(
    `Runtime image inventory failed:\n${runtimeInventoryResult.stdout}${runtimeInventoryResult.stderr}`
  );
}
const runtimeInventoryEvidence = JSON.parse(
  await readFile(runtimeInventoryReport, "utf8")
);
if (
  runtimeInventoryEvidence.counts.selectedRuntimeImages !== 2 ||
  runtimeInventoryEvidence.counts.verifiedRuntimeImages !== 0 ||
  runtimeInventoryEvidence.runtimeImages.selectedPaths.length !== 2
) {
  throw new Error("Runtime image inventory report has incorrect counts.");
}

const wrongHeaderServer = await runtimeImageServer({ source: "redirected-original" });
const wrongHeaderConfig = join(root, "runtime-wrong-header.config.mjs");
await writeFile(wrongHeaderConfig, `export default ${JSON.stringify({
  outputDirectory: runtime,
  site,
  output: join(root, "runtime-wrong-header-report.json"),
  sitemapUrl: `${site}/sitemap.xml`,
  runtimeImagePrefixes: ["/runtime/*"],
  runtimeImageBaseUrl: wrongHeaderServer.url,
  runtimeImageRequiredHeaders: { "x-image-source": "fixture-transform" },
  runtimeImageMaximumChecks: 1
})};\n`);
const wrongHeaderResult = verifyWithConfig(wrongHeaderConfig);
const wrongHeaderCombined = `${wrongHeaderResult.stdout}${wrongHeaderResult.stderr}`;
if (
  wrongHeaderResult.status === 0 ||
  !wrongHeaderCombined.includes(
    "runtime image header x-image-source is redirected-original, expected fixture-transform"
  )
) {
  throw new Error("Runtime image verification accepted an unexpected delivery source.");
}
wrongHeaderServer.child.kill();

const invalid = await fixture("invalid");
await writeFile(join(invalid, "assets", "large.png"), Buffer.alloc(100_001));
await writeFile(join(invalid, "robots.txt"), `User-agent: *\nSitemap: ${site}/wrong.xml\n`);
await page(invalid, "/", html({
  route: "/",
  title: "This title is intentionally much too long for a reliable search result presentation and must fail",
  pageDescription: "Too short",
  body: '<h1>Home</h1><a href="/legacy/">Legacy</a><a href="/missing/">Missing</a><img src="/assets/large.png" alt="Large">'
}));
await page(invalid, "/about/", html({
  route: "/about/",
  title: "Duplicate",
  body: "<h1>About</h1>"
}));
await page(invalid, "/contact/", html({
  route: "/contact/",
  title: "Duplicate",
  body: "<h1>Contact</h1>"
}));
await page(invalid, "/legacy/", '<!doctype html><html><head><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=/about/"></head></html>');
const invalidOutput = join(root, "invalid-report.json");
const invalidResult = verify(invalid, invalidOutput);
const combined = `${invalidResult.stdout}${invalidResult.stderr}`;
for (const expected of [
  "title is",
  "meta description is 9 characters",
  "internal link targets a redirect",
  "internal page link is not built",
  "has no incoming internal links",
  "image exceeds 100000 bytes",
  "robots.txt does not advertise",
  "title duplicates"
]) {
  if (invalidResult.status === 0 || !combined.includes(expected)) throw new Error(`Invalid site-health fixture did not report: ${expected}`);
}
const invalidReport = JSON.parse(await readFile(invalidOutput, "utf8"));
if (invalidReport.counts.errors < 8) throw new Error("Invalid site-health report did not preserve all expected failures.");

const flatDir = join(root, "file-output");
await mkdir(join(flatDir, "articles"), { recursive: true });
await writeFile(join(flatDir, "robots.txt"), `User-agent: *\nSitemap: ${site}/sitemap.xml\n`);
await page(flatDir, "/", html({
  route: "/",
  title: "Public Service Technology Resources",
  pageDescription: "Explore our public service resources and learn how to plan a technology project, identify partners and understand the available resources.",
  body: '<main><h1>Public Service Technology Resources</h1><a href="/articles/release">Read the guide</a></main>'
}));
const article = join(flatDir, "articles", "release.html");
const flatPage = html({
  route: "/articles/release",
  title: "Public Service Technology Guide",
  h1: "Public Service Technology Guide",
  body: "<main><h1>Public Service Technology Guide</h1><p>This public service technology guide explains how agencies evaluate secure systems, accessible delivery, operational reliability and measurable outcomes.</p></main>"
});
await writeFile(article, flatPage);
function verifyFlat(...extra) {
  return spawnSync(process.execPath, [verifier.pathname, `--dir=${flatDir}`, `--site=${site}`,
    `--output=${join(root, "flat-report.json")}`, "--trailing-slash=never", ...extra], { encoding: "utf8" });
}
const flatResult = verifyFlat("--html-routing=extensionless");
if (flatResult.status !== 0) throw new Error(flatResult.stdout + flatResult.stderr);
if (verifyFlat().status === 0) throw new Error("File extensions must be preserved by default.");
if (verifyFlat("--html-routing=typo").status === 0) throw new Error("Unknown HTML routing mode accepted.");
await writeFile(article, flatPage.replace("/articles/release", "/articles/different"));
const wrongRoute = verifyFlat("--html-routing=extensionless");
if (wrongRoute.status === 0 || !/canonical/i.test(wrongRoute.stdout + wrongRoute.stderr)) {
  throw new Error("Canonical drift went undetected for file output.");
}

await rm(root, { recursive: true, force: true });
log("Site health verifier tests passed.");
