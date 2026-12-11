import assert from "node:assert/strict";
import { test } from "node:test";
import * as loginRoute from "../app/api/login/route.js";
import * as oldRewriteRoute from "../app/api/old-resume-rewrite/route.js";
import * as templateDefaultRoute from "../app/api/custom-templates/default/route.js";
import * as templatesRoute from "../app/api/custom-templates/route.js";
import * as rewriteRoute from "../app/api/new-resume-rewrite/route.js";
import * as templateRoute from "../app/api/custom-templates/[templateId]/route.js";
import * as atsRoute from "../app/api/ats/route.js";

const retiredRoutes = [
  [loginRoute, ["POST"]],
  [oldRewriteRoute, ["POST"]],
  [templateDefaultRoute, ["PUT"]],
  [templatesRoute, ["GET", "POST"]],
  [rewriteRoute, ["POST"]],
  [templateRoute, ["GET", "DELETE"]],
  [atsRoute, ["POST"]],
];

for (const [route, methods] of retiredRoutes) {
  for (const method of methods) {
    test(`retired Vercel ${method} route returns 410 JSON`, async () => {
      const response = await route[method](
        new Request("https://frontend.example.test/api/legacy")
      );

      assert.equal(response.status, 410);
      assert.match(response.headers.get("content-type"), /application\/json/);
      assert.deepEqual(await response.json(), {
        error:
          "This legacy Vercel API route is retired. Use the Express backend.",
      });
    });
  }
}
