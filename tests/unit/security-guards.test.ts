import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Grep-style guards from BUILD_PLAN §5.7 and §8 (security tests).

function walk(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".next", ".git", "test-results", "playwright-report"].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
}

const migrations = walk("supabase/migrations", [".sql"]);
const appCode = [...walk("app", [".ts", ".tsx"]), ...walk("src", [".ts", ".tsx"]), "proxy.ts"];

describe("security guards", () => {
  it("has migrations to check", () => {
    expect(migrations.length).toBeGreaterThan(0);
  });

  it("no password column outside Supabase auth", () => {
    const offenders = migrations.filter((f) =>
      /\bpassword\w*\s+(text|varchar|character|bytea)/i.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("no NEXT_PUBLIC_ variable that looks like a secret", () => {
    const pattern = /NEXT_PUBLIC_\w*(SECRET|SERVICE_ROLE|PRIVATE|PEPPER|ENC_KEY|SALT|TOKEN)\w*/;
    const files = [...appCode, ".env.example"].filter((f) => pattern.test(readFileSync(f, "utf8")));
    expect(files).toEqual([]);
  });

  it("client components never import the service-role client or server modules", () => {
    const offenders = appCode.filter((f) => {
      const src = readFileSync(f, "utf8");
      return /^["']use client["']/m.test(src) && /@\/server\/(db|auth|config|audit|permissions)/.test(src);
    });
    expect(offenders).toEqual([]);
  });

  it("the service-role key is only read in the admin client and config", () => {
    const offenders = appCode.filter(
      (f) =>
        readFileSync(f, "utf8").includes("SUPABASE_SERVICE_ROLE_KEY") && !/admin-client\.ts$|env-schema\.ts$/.test(f),
    );
    expect(offenders).toEqual([]);
  });

  it("no fetch to a hard-coded external host in app code", () => {
    const offenders = appCode.filter((f) =>
      /fetch\(\s*["'`]https?:\/\/(?!127\.0\.0\.1|localhost)/.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  // Slim 2: the only outbound call is the optional cloud AI fallback, in one server-only module.
  it("only src/server/ai/gateway.ts calls fetch in src/server", () => {
    const offenders = appCode.filter(
      (f) =>
        /(^|[\\/])src[\\/]server[\\/]/.test(f) &&
        /\bfetch(Impl)?\(/.test(readFileSync(f, "utf8")) &&
        !/gateway\.ts$|mailer[\\/]index\.ts$/.test(f),
    );
    expect(offenders).toEqual([]);
  });

  it("the gateway key and the JWT secret are read only where they're used", () => {
    const uses = (name: string, allowed: RegExp) =>
      appCode.filter((f) => readFileSync(f, "utf8").includes(name) && !allowed.test(f));
    expect(
      uses("AI_GATEWAY_API_KEY", /env-schema\.ts$|ai-actions\.ts$|routing\.ts$|settings[\\/]ai[\\/]page\.tsx$/),
    ).toEqual([]);
    expect(
      uses("SUPABASE_JWT_SECRET", /env-schema\.ts$|worker-client\.ts$|worker-api\.ts$|settings[\\/]ai[\\/]page\.tsx$/),
    ).toEqual([]);
  });

  it("no Ollama cloud model tag is hard-coded anywhere", () => {
    const files = [...appCode, ...walk("worker", [".mjs"])];
    const offenders = files.filter((f) => /["'`][\w.-]+:[\w.-]*-?cloud["'`]/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  // Slim 3: the Google profile audit is manual. No Google Business Profile API, OAuth or googleapis until Google
  // grants API access (docs/SLIM_PLAN.md, Deferred).
  it("no Google Business Profile API client, Google OAuth or googleapis dependency", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as Record<string, Record<string, string>>;
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((d) => /googleapis|google-auth|@google-cloud|mybusiness/i.test(d))).toEqual([]);
    const offenders = [...appCode, ...walk("worker", [".mjs"])].filter((f) =>
      /mybusiness[a-z]*\.googleapis\.com|businessprofile|accounts\.google\.com\/o\/oauth2|oauth2\.googleapis\.com/i.test(
        readFileSync(f, "utf8"),
      ),
    );
    expect(offenders).toEqual([]);
  });

  // Slim 4: listings are CSV in, CSV out. No marketplace connectors and no scraping.
  it("no marketplace API client and no requests to amazon.com product pages", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as Record<string, Record<string, string>>;
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(
      deps.filter((d) =>
        /amazon-sp-api|selling-partner|sp-api|@shopify\/|shopify-api|walmart|puppeteer|cheerio|jsdom|playwright-extra/i.test(
          d,
        ),
      ),
    ).toEqual([]);
    const offenders = [...appCode, ...walk("worker", [".mjs"])].filter((f) =>
      /https?:\/\/(www\.)?amazon\.[a-z.]+\/|sellingpartnerapi|myshopify\.com\/admin|marketplace\.walmartapis\.com/i.test(
        readFileSync(f, "utf8"),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it("no code calls Cal.com or references the AAFES pipeline", () => {
    const offenders = [...appCode, ...migrations, ...walk("worker", [".mjs", ".md"])].filter((f) =>
      /https?:\/\/[^\s'"`]*cal\.com|aafes-pim-pipeline/i.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
