export interface ParsedCareDate {
  date: string;
  year: number;
  month: number;
  day: number;
}

export interface DateOverrides {
  year?: number;
  month?: number;
}

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const FULL_WIDTH_DIGITS = "０１２３４５６７８９";

export function normalizeDateText(value: string): string {
  return value
    .replace(/[０-９]/g, (char) => String(FULL_WIDTH_DIGITS.indexOf(char)))
    .replace(/[／]/g, "/")
    .replace(/[－ー]/g, "-")
    .replace(/[（）]/g, (char) => (char === "（" ? "(" : ")"))
    .trim();
}

export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value])
  );

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second)
  };
}

export function localDateString(date: Date, timeZone: string): string {
  const parts = getZonedParts(date, timeZone);
  return toDateString(parts.year, parts.month, parts.day);
}

export function toDateString(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function inferYear(month: number, now: Date, timeZone: string): number {
  const current = getZonedParts(now, timeZone);
  return month < current.month ? current.year + 1 : current.year;
}

export function parseCareDate(
  answerText: string,
  questionText: string,
  now: Date,
  timeZone: string,
  overrides: DateOverrides = {}
): ParsedCareDate | null {
  const answer = normalizeDateText(answerText);
  const question = normalizeDateText(questionText);
  const joined = `${answer} ${question}`;

  const explicit = answer.match(/(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
  if (explicit) {
    return buildDate(Number(explicit[1]), Number(explicit[2]), Number(explicit[3]));
  }

  const answerMonthDay =
    answer.match(/(?:^|[^\d])(\d{1,2})\s*(?:月|\/|-)\s*(\d{1,2})\s*日?(?:$|[^\d])/) ??
    answer.match(/(?:^|[^\d])(\d{1,2})\s*月\s*(\d{1,2})(?:$|[^\d])/);

  let month = overrides.month;
  let day: number | undefined;

  if (answerMonthDay) {
    month = Number(answerMonthDay[1]);
    day = Number(answerMonthDay[2]);
  } else {
    const answerDay =
      answer.match(/(?:^|[^\d])(\d{1,2})\s*日(?:$|[^\d])/) ??
      answer.match(/(?:^|[^\d])(\d{1,2})(?:$|[^\d])/);
    day = answerDay ? Number(answerDay[1]) : undefined;
  }

  if (month === undefined) {
    const questionMonth = joined.match(/(?:(20\d{2})\s*年\s*)?(\d{1,2})\s*月/);
    if (questionMonth) {
      month = Number(questionMonth[2]);
    }
  }

  if (day === undefined || month === undefined) {
    return null;
  }

  const explicitYear = joined.match(/(20\d{2})\s*年/);
  const year = overrides.year ?? (explicitYear ? Number(explicitYear[1]) : inferYear(month, now, timeZone));
  return buildDate(year, month, day);
}

function buildDate(year: number, month: number, day: number): ParsedCareDate | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return {
    year,
    month,
    day,
    date: toDateString(year, month, day)
  };
}
