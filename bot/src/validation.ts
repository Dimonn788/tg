export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

const NICKNAME_RE = /^[A-Za-z0-9_]{3,16}$/;
const TG_USERNAME_RE = /^[A-Za-z0-9_]{5,32}$/;

export function validateNickname(input: string): ValidationResult<string> {
  const value = input.trim();
  if (!value) {
    return { ok: false, error: "Никнейм не может быть пустым. Укажите ник латиницей, например: Steve_2026." };
  }
  if (!NICKNAME_RE.test(value)) {
    return {
      ok: false,
      error: "Никнейм должен состоять из латинских букв, цифр и «_», длина — от 3 до 16 символов. Без пробелов и кириллицы.",
    };
  }
  return { ok: true, value };
}

export function validateRealName(input: string): ValidationResult<string> {
  const value = input.trim().replace(/\s+/g, " ");
  if (value.length < 2 || value.length > 50) {
    return { ok: false, error: "Имя должно содержать от 2 до 50 символов." };
  }
  return { ok: true, value };
}

export function validateAge(input: string): ValidationResult<number> {
  const value = input.trim();
  if (!/^\d{1,2}$/.test(value)) {
    return { ok: false, error: "Укажите возраст целым числом от 5 до 99. Например: 16." };
  }
  const age = Number(value);
  if (!Number.isInteger(age) || age < 5 || age > 99) {
    return { ok: false, error: "Укажите возраст целым числом от 5 до 99. Например: 16." };
  }
  return { ok: true, value: age };
}

export function validateAdequacyRating(input: string): ValidationResult<number> {
  const value = input.trim();
  if (!/^\d{1,2}$/.test(value)) {
    return { ok: false, error: "Оценка должна быть целым числом от 1 до 10." };
  }
  const rating = Number(value);
  if (!Number.isInteger(rating) || rating < 1 || rating > 10) {
    return { ok: false, error: "Оценка должна быть целым числом от 1 до 10." };
  }
  return { ok: true, value: rating };
}

export function validateTelegramUsername(input: string): ValidationResult<string> {
  const cleaned = input.trim().replace(/^@/, "");
  if (!TG_USERNAME_RE.test(cleaned)) {
    return {
      ok: false,
      error: "Username в Telegram должен состоять из латинских букв, цифр и «_», длина — от 5 до 32 символов. Например: @username.",
    };
  }
  return { ok: true, value: `@${cleaned}` };
}
