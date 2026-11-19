export function errorHandler(error, request, response, next) {
  if (response.headersSent) {
    return next(error);
  }

  if (error.type === "entity.parse.failed") {
    return response.status(400).json({ error: "Invalid JSON request body" });
  }

  const status =
    Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
      ? error.status
      : 500;

  if (status >= 500) {
    console.error("Backend request failed:", {
      name: error.name,
      status,
    });
  }

  return response.status(status).json({
    error: status >= 500 ? "Internal server error" : error.message,
  });
}
