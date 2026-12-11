export function formatCustomTemplateDate(uploadedAt, locale) {
  if (typeof uploadedAt !== "string" || !uploadedAt.trim()) {
    return "Date unavailable";
  }

  const date = new Date(uploadedAt);
  if (Number.isNaN(date.getTime())) {
    return "Date unavailable";
  }

  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
  }).format(date);
}
