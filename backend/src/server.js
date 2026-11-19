import app from "./app.js";
import { customTemplateStorage } from "./services/customTemplateStorage.js";

const port = Number(process.env.PORT || 5000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid PORT value: ${process.env.PORT}`);
}

const initialization = await customTemplateStorage.initializeDefaultCustomTemplate();
if (initialization.status === "asset-missing") {
  console.warn(
    `Initial DOCX template is missing: ${initialization.assetPath}`
  );
} else if (initialization.status === "invalid-default") {
  console.error(
    `Configured default template is missing: ${initialization.defaultTemplateId}`
  );
}

app.listen(port, "0.0.0.0", () => {
  console.log(`Resume Rewriter backend listening on 0.0.0.0:${port}`);
});
