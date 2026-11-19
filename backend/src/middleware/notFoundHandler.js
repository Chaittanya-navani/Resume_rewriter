export function notFoundHandler(request, response) {
  return response.status(404).json({ error: "Not found" });
}
