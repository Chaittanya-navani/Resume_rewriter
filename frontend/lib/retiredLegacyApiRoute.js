export function retiredLegacyApiRoute() {
  return Response.json(
    { error: "This legacy Vercel API route is retired. Use the Express backend." },
    { status: 410 }
  );
}
