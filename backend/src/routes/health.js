import { Router } from "express";

const router = Router();

router.get("/", (request, response) => {
  response.json({
    status: "ok",
    service: "resume-rewriter-backend",
  });
});

export default router;
