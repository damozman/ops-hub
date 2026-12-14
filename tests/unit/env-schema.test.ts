import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/lib/env-schema";

const valid = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-anon-key-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-key-service-key-service",
  APP_BASE_URL: "http://127.0.0.1:3000",
  AUDIT_IP_HASH_SALT: "x".repeat(32),
};

describe("parseServerEnv", () => {
  it("applies defaults, including DEPLOY_MODE=cloud", () => {
    const env = parseServerEnv(valid);
    expect(env.DEPLOY_MODE).toBe("cloud");
    expect(env.MAILER_DRIVER).toBe("local");
    expect(env.APP_ENV).toBe("development");
  });
  it("accepts lan mode", () => {
    expect(parseServerEnv({ ...valid, DEPLOY_MODE: "lan" }).DEPLOY_MODE).toBe("lan");
  });
  it("rejects unknown deploy modes", () => {
    expect(() => parseServerEnv({ ...valid, DEPLOY_MODE: "edge" })).toThrow(/DEPLOY_MODE/);
  });
  it("names the missing variable without echoing values", () => {
    const { SUPABASE_SERVICE_ROLE_KEY: _omit, ...rest } = valid;
    void _omit;
    expect(() => parseServerEnv(rest)).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });
  it("requires a long audit salt", () => {
    expect(() => parseServerEnv({ ...valid, AUDIT_IP_HASH_SALT: "short" })).toThrow(/AUDIT_IP_HASH_SALT/);
  });
  it("refuses the local mail catcher in production", () => {
    expect(() => parseServerEnv({ ...valid, APP_ENV: "production" })).toThrow(/MAILER_DRIVER/);
  });
});

describe("settings left empty, as .env.example ships them", () => {
  it("treats empty optional settings as not set", () => {
    const env = parseServerEnv({
      ...valid,
      CRON_SECRET: "",
      TOKEN_HASH_PEPPER: "",
      SUPABASE_JWT_SECRET: "",
      AI_GATEWAY_API_KEY: "",
      AI_GATEWAY_MODEL: "",
    });
    expect(env.CRON_SECRET).toBeUndefined();
    expect(env.TOKEN_HASH_PEPPER).toBeUndefined();
    expect(env.SUPABASE_JWT_SECRET).toBeUndefined();
    expect(env.AI_GATEWAY_API_KEY).toBeUndefined();
    expect(env.AI_GATEWAY_MODEL).toBeUndefined();
  });
  it("uses the default for an empty setting that has one", () => {
    const env = parseServerEnv({ ...valid, APP_ENV: "", MAILPIT_URL: "", FORMS_RATE_LIMIT_PER_MIN: "" });
    expect(env.APP_ENV).toBe("development");
    expect(env.MAILPIT_URL).toBe("http://127.0.0.1:54324");
    expect(env.FORMS_RATE_LIMIT_PER_MIN).toBe(10);
  });
  it("still rejects an empty required setting and a short optional one", () => {
    expect(() => parseServerEnv({ ...valid, SUPABASE_SERVICE_ROLE_KEY: "" })).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
    expect(() => parseServerEnv({ ...valid, TOKEN_HASH_PEPPER: "short" })).toThrow(/TOKEN_HASH_PEPPER/);
  });
});

describe("Phase 1 settings", () => {
  it("defaults the form rate limit to 10 per minute and the mail catcher to localhost", () => {
    const env = parseServerEnv(valid);
    expect(env.FORMS_RATE_LIMIT_PER_MIN).toBe(10);
    expect(env.MAILPIT_URL).toBe("http://127.0.0.1:54324");
    expect(env.CRON_SECRET).toBeUndefined();
  });
  it("rejects a short cron secret", () => {
    expect(() => parseServerEnv({ ...valid, CRON_SECRET: "short" })).toThrow(/CRON_SECRET/);
  });
});
