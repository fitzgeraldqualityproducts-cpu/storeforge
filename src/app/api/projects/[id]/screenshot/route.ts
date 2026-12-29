import { HttpError, json, rateLimit, route } from "@/lib/api";
import { env } from "@/lib/config";
import { getProject } from "@/lib/db/projects";
import { MAX_SCREENSHOTS, readScreenshots } from "@/lib/pipeline/screenshot";
import { POLICIES } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Screenshots of a product page the app couldn't open (multipart field "files"). The details are
 * read off them and the product photo is cut out, so the store can be built anyway.
 */
export const POST = route<Ctx>(async (req, { params }) => {
  const { id } = await params;
  rateLimit(req, "upload", POLICIES.upload);
  await getProject(id);
  const maxBytes = env().MAX_UPLOAD_MB * 1024 * 1024;
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes * MAX_SCREENSHOTS + 1024 * 1024)
    throw new HttpError(413, "Upload too large");
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new HttpError(400, "Expected multipart/form-data with image files");
  }
  const files = form.getAll("files").filter((f): f is File => typeof f !== "string");
  if (!files.length) throw new HttpError(400, "No screenshot received");
  if (files.length > MAX_SCREENSHOTS)
    throw new HttpError(400, `Send at most ${MAX_SCREENSHOTS} screenshots at a time`);
  for (const f of files)
    if (f.size > maxBytes)
      throw new HttpError(
        400,
        `${f.name || "A screenshot"} is larger than ${env().MAX_UPLOAD_MB} MB`,
      );
  const result = await readScreenshots(
    id,
    await Promise.all(
      files.map(async (f) => ({
        name: f.name.slice(0, 120) || "screenshot",
        buffer: Buffer.from(await f.arrayBuffer()),
      })),
    ),
  );
  return json(result, 201);
});
