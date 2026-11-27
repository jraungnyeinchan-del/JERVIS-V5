#!/usr/bin/env node
// Zero-dependency validator for the DESIGN-ARENA-PROTOCOL wire formats.
// Usage: node tools/validate.mjs <brief|result> <file.json>
// Exit 0 = valid; exit 1 = invalid (reasons printed); exit 2 = usage error.
// Supports the JSON-Schema subset the two schemas use: type (string or array),
// const, enum, pattern, minLength, minItems, minimum, maximum, required,
// properties, additionalProperties, items.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCHEMA_DIR = join(HERE, "..", "schemas");
const KINDS = {
  brief: join(SCHEMA_DIR, "brief.schema.json"),
  result: join(SCHEMA_DIR, "result.schema.json"),
};

function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  const t = typeof v;
  if (t === "number") return Number.isInteger(v) ? "integer" : "number";
  return t;
}

function typeMatches(actual, expected) {
  if (expected === "number") return actual === "number" || actual === "integer";
  return actual === expected;
}

function validate(schema, value, path, errors) {
  if (schema.type !== undefined) {
    const expected = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = typeOf(value);
    if (!expected.some((e) => typeMatches(actual, e))) {
      errors.push(`${path || "(root)"}: expected type ${expected.join("|")}, got ${actual}`);
      return; // further checks assume the right shape
    }
  }
  if ("const" in schema && value !== schema.const) {
    errors.push(`${path || "(root)"}: must equal ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum && !schema.enum.some((e) => e === value)) {
    errors.push(`${path || "(root)"}: must be one of ${JSON.stringify(schema.enum)}`);
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: shorter than minLength ${schema.minLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: does not match pattern ${schema.pattern}`);
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: below minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path}: above maximum ${schema.maximum}`);
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path}: fewer than minItems ${schema.minItems}`);
    }
    if (schema.items) {
      value.forEach((item, i) => validate(schema.items, item, `${path}[${i}]`, errors));
    }
  }
  if (typeOf(value) === "object") {
    for (const req of schema.required || []) {
      if (!(req in value)) errors.push(`${path || "(root)"}: missing required field "${req}"`);
    }
    const props = schema.properties || {};
    for (const [key, sub] of Object.entries(props)) {
      if (key in value) validate(sub, value[key], path ? `${path}.${key}` : key, errors);
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in props)) errors.push(`${path || "(root)"}: unknown field "${key}" (additionalProperties=false)`);
      }
    }
  }
}

export function validateKind(kind, value) {
  const schema = JSON.parse(readFileSync(KINDS[kind], "utf8"));
  const errors = [];
  validate(schema, value, "", errors);
  return errors;
}

// ---- CLI ----
if (process.argv[1] && process.argv[1].endsWith("validate.mjs")) {
  const [kind, file] = process.argv.slice(2);
  if (!kind || !file || !KINDS[kind]) {
    console.error("usage: node tools/validate.mjs <brief|result> <file.json>");
    process.exit(2);
  }
  let value;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    console.error(`FAIL: cannot parse JSON: ${e.message}`);
    process.exit(1);
  }
  const errors = validateKind(kind, value);
  if (errors.length) {
    console.error(`FAIL: ${file} is not a valid ${kind} (${errors.length} error(s)):`);
    for (const e of errors) console.error("  - " + e);
    process.exit(1);
  }
  console.log(`PASS: ${file} is a valid ${kind}`);
}
