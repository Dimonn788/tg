import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  validateAdequacyRating,
  validateAge,
  validateNickname,
  validateRealName,
  validateTelegramUsername,
} from "../src/validation.js";

describe("validateNickname", () => {
  it("принимает корректные Java-никнеймы и обрезает пробелы", () => {
    assert.deepEqual(validateNickname("  Alex_2026  "), { ok: true, value: "Alex_2026" });
    assert.deepEqual(validateNickname("A_1"), { ok: true, value: "A_1" });
    assert.deepEqual(validateNickname("Player1234567890"), { ok: true, value: "Player1234567890" });
  });

  it("отклоняет кириллицу, пробелы, спецсимволы и неверную длину", () => {
    for (const value of ["", "ab", "Alex 2026", "Алекс", "Alex-2026", "A".repeat(17), "nick$name", "nick.name"]) {
      assert.equal(validateNickname(value).ok, false, `должен быть отклонён: ${JSON.stringify(value)}`);
    }
  });
});

describe("validateRealName", () => {
  it("нормализует пробелы и проверяет длину", () => {
    assert.deepEqual(validateRealName("  Алекс   Иванов "), { ok: true, value: "Алекс Иванов" });
    assert.equal(validateRealName("А").ok, false);
    assert.equal(validateRealName("А".repeat(51)).ok, false);
  });
});

describe("validateAge", () => {
  it("принимает целое число от 5 до 99", () => {
    assert.deepEqual(validateAge(" 16 "), { ok: true, value: 16 });
    assert.deepEqual(validateAge("5"), { ok: true, value: 5 });
    assert.deepEqual(validateAge("99"), { ok: true, value: 99 });
  });

  it("отклоняет дроби, текст и выход за границы", () => {
    for (const value of ["4", "100", "16.5", "шестнадцать", "-1", "007", "1e2", ""]) {
      assert.equal(validateAge(value).ok, false, `должен быть отклонён: ${JSON.stringify(value)}`);
    }
  });
});

describe("validateAdequacyRating", () => {
  it("принимает только целые числа от 1 до 10", () => {
    assert.deepEqual(validateAdequacyRating("1"), { ok: true, value: 1 });
    assert.deepEqual(validateAdequacyRating("10"), { ok: true, value: 10 });
    for (const value of ["0", "11", "5.5", "десять", "", "-3"]) {
      assert.equal(validateAdequacyRating(value).ok, false, `должен быть отклонён: ${JSON.stringify(value)}`);
    }
  });
});

describe("validateTelegramUsername", () => {
  it("добавляет @ и принимает корректный username", () => {
    assert.deepEqual(validateTelegramUsername("@alex_tg"), { ok: true, value: "@alex_tg" });
    assert.deepEqual(validateTelegramUsername("  alex_tg "), { ok: true, value: "@alex_tg" });
    assert.deepEqual(validateTelegramUsername("User12345"), { ok: true, value: "@User12345" });
  });

  it("отклоняет слишком короткие username и недопустимые символы", () => {
    for (const value of ["@abc", "user name", "user-name", "@user.name", "a".repeat(33), "@"]) {
      assert.equal(validateTelegramUsername(value).ok, false, `должен быть отклонён: ${JSON.stringify(value)}`);
    }
  });
});
