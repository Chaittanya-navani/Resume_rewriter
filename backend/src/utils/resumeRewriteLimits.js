const DEFAULT_MAX_FILE_SIZE = 5 * 1024 * 1024;
const configuredFileSize = Number(
  process.env.MAX_FILE_SIZE || DEFAULT_MAX_FILE_SIZE
);

if (!Number.isSafeInteger(configuredFileSize) || configuredFileSize <= 0) {
  throw new Error("MAX_FILE_SIZE must be a positive integer");
}

export const MAX_FILE_SIZE = configuredFileSize;
