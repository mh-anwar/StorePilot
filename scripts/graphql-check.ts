// pnpm graphql:check
// Validates every GraphQL document in app/lib/shopify/queries.ts against the
// Shopify Admin API schema for the version the app uses (shopify.app.toml
// `api_version`, the same as ApiVersion in app/shopify.server.ts). Catches a
// renamed or removed field before Shopify does at runtime.
//
// The schema is downloaded from Shopify's public schema proxy (the URL
// @shopify/api-codegen-preset uses) and cached in node_modules/.cache.
// Offline: set ADMIN_SCHEMA_FILE to an introspection JSON (or .graphql SDL).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  buildClientSchema,
  buildSchema,
  getIntrospectionQuery,
  parse,
  validate,
  type GraphQLSchema,
  type IntrospectionQuery,
} from "graphql";
import * as queries from "../app/lib/shopify/queries";

function apiVersion(): string {
  const toml = readFileSync("shopify.app.toml", "utf8");
  const match = /^\s*api_version\s*=\s*"([^"]+)"/m.exec(toml);
  if (!match) throw new Error("No api_version in shopify.app.toml");
  return match[1];
}

async function loadSchema(version: string): Promise<GraphQLSchema> {
  const file = process.env.ADMIN_SCHEMA_FILE;
  if (file) {
    const text = readFileSync(file, "utf8");
    if (file.endsWith(".graphql")) return buildSchema(text);
    const json = JSON.parse(text) as { data?: IntrospectionQuery } & IntrospectionQuery;
    return buildClientSchema(json.data ?? json);
  }
  const cacheDir = path.join("node_modules", ".cache");
  const cache = path.join(cacheDir, `shopify-admin-schema-${version}.json`);
  if (!existsSync(cache)) {
    const url = `https://shopify.dev/admin-graphql-direct-proxy/${version}`;
    console.log(`Downloading the Admin API ${version} schema from ${url}`);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query: getIntrospectionQuery() }),
    });
    if (!res.ok) throw new Error(`Schema download failed: HTTP ${res.status}`);
    const body = (await res.json()) as { data?: IntrospectionQuery; errors?: unknown };
    if (!body.data) throw new Error(`Schema download returned no data: ${JSON.stringify(body.errors ?? body).slice(0, 300)}`);
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(cache, JSON.stringify(body.data));
  }
  return buildClientSchema(JSON.parse(readFileSync(cache, "utf8")) as IntrospectionQuery);
}

async function main() {
  const version = apiVersion();
  const schema = await loadSchema(version);
  const documents: Array<[string, string]> = [];
  for (const [name, value] of Object.entries(queries) as Array<[string, unknown]>) {
    if (typeof value === "string" && /\b(query|mutation)\b/.test(value)) documents.push([name, value]);
  }
  let failed = 0;
  for (const [name, source] of documents) {
    const errors = validate(schema, parse(source));
    if (errors.length) {
      failed++;
      console.error(`✗ ${name}`);
      for (const e of errors) console.error(`    ${e.message}`);
    } else {
      console.log(`✓ ${name}`);
    }
  }
  if (!documents.length) throw new Error("No GraphQL documents found in app/lib/shopify/queries.ts");
  console.log(`\n${documents.length - failed}/${documents.length} documents valid against Admin API ${version}.`);
  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
