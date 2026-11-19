export class AtsPdfError extends Error {
  constructor() {
    super("The uploaded PDF could not be read");
    this.name = "AtsPdfError";
    this.status = 422;
    this.code = "INVALID_PDF";
  }
}

export function hasPdfSignature(buffer) {
  return (
    Buffer.isBuffer(buffer) &&
    buffer.subarray(0, 1024).includes(Buffer.from("%PDF-"))
  );
}

export async function extractAtsPdfText(buffer, { PdfReaderClass } = {}) {
  if (!hasPdfSignature(buffer)) {
    throw new AtsPdfError();
  }

  let Reader = PdfReaderClass;
  if (!Reader) {
    ({ PdfReader: Reader } = await import("pdfreader"));
  }
  if (typeof Reader !== "function") {
    throw new Error("The PDF reader is unavailable");
  }

  return new Promise((resolve, reject) => {
    let completed = false;
    const textParts = [];

    const rejectUnreadable = () => {
      if (!completed) {
        completed = true;
        reject(new AtsPdfError());
      }
    };

    try {
      new Reader().parseBuffer(buffer, (error, item) => {
        if (completed) return;
        if (error) return rejectUnreadable();
        if (!item) {
          completed = true;
          const extractedText = textParts.join(" ").trim();
          if (!extractedText) {
            reject(new AtsPdfError());
          } else {
            resolve(extractedText);
          }
          return;
        }
        if (typeof item.text === "string") {
          textParts.push(item.text);
        }
      });
    } catch {
      rejectUnreadable();
    }
  });
}
