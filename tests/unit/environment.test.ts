import { expect, test } from "bun:test";
import { loadEnvironment } from "../../src/config/environment";

const example = Object.fromEntries(
  (await Bun.file(".env.example").text()).split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);

test("loads valid local environment", () => {
  expect(loadEnvironment(example).database.port).toBe(5432);
});

test("rejects an absent required value", () => {
  expect(() => loadEnvironment({ ...example, DB_NAME: undefined })).toThrow("DB_NAME");
});

test("rejects invalid numeric settings", () => {
  expect(() => loadEnvironment({ ...example, APP_PORT: "65536" })).toThrow("APP_PORT");
});

test("rejects external SQS endpoints", () => {
  expect(() => loadEnvironment({ ...example, SQS_ENDPOINT: "https://sqs.us-east-1.amazonaws.com" })).toThrow("SQS_ENDPOINT");
});

test("rejects shared database roles", () => {
  expect(() => loadEnvironment({ ...example, DB_APP_USER: example.DB_MIGRATION_USER })).toThrow();
});
