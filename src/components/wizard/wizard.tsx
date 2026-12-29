"use client";
import {
  ArrowLeftIcon,
  CheckIcon,
  CircleDashedIcon,
  ImageUpIcon,
  Loader2Icon,
  WandSparklesIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { LogoMark } from "@/components/app/logo-mark";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { useProjectEvents, useProjectView } from "@/hooks/use-project";
import type { PublicCapabilities } from "@/lib/config";
import { api, describeError } from "@/lib/client/api";
import { WIZARD_STEPS, type JobView, type WizardStep } from "@/lib/schemas";
import { cn } from "@/lib/utils";
import { WizardProvider, useStartJob, type WizardCtx } from "./context";
import { JobStrip } from "./job-strip";
import { HeaderPreviewButton } from "./preview-panel";
import { STEP_JOBS } from "./step-meta";
import { Stepper } from "./stepper";
import { InputStep } from "./steps/input-step";
import { AnalysisStep } from "./steps/analysis-step";
import { BrandStep } from "./steps/brand-step";
import { ListingStep } from "./steps/listing-step";
import { ImagesStep } from "./steps/images-step";
import { ContentStep } from "./steps/content-step";
import { ExportStep } from "./steps/export-step";

const STEP_COMPONENTS: Record<WizardStep, React.ComponentType> = {
  input: InputStep,
  analysis: AnalysisStep,
  brand: BrandStep,
  listing: ListingStep,
  images: ImagesStep,
  content: ContentStep,
  export: ExportStep,
};

export function Wizard({
  projectId,
  initialStep,
  capabilities,
}: {
  projectId: string;
  initialStep: WizardStep;
  capabilities: PublicCapabilities;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [step, setStep] = useState<WizardStep>(initialStep);
  // While the store is being built the progress screen replaces the step, unless the merchant
  // opens a step themselves.
  const [peeking, setPeeking] = useState(false);
  // After an unreadable link the screenshot request stands alone until the full form is asked for.
  const [fullForm, setFullForm] = useState(false);
  const view = useProjectView(projectId);

  const show = useCallback(
    (s: WizardStep) => {
      setStep(s);
      router.replace(`${pathname}?step=${s}`, { scroll: false });
      requestAnimationFrame(() => {
        document.getElementById("main")?.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    },
    [pathname, router],
  );
  const goTo = useCallback(
    (s: WizardStep) => {
      setPeeking(true);
      show(s);
    },
    [show],
  );
  // A finished build lands on the last step: preview, checklist, push and download.
  const events = useProjectEvents(projectId, (job) => {
    if (job.type !== "pipeline") return;
    setPeeking(false);
    if (job.status === "succeeded") show("export");
  });

  const activeJobs = useMemo(() => {
    const live = events.active;
    const persisted =
      view.data?.jobs.filter(
        (j) => (j.status === "queued" || j.status === "running") && !(j.id in events.jobs),
      ) ?? [];
    return [...live, ...persisted];
  }, [events.active, events.jobs, view.data]);

  const runningSteps = useMemo(() => {
    const set = new Set<WizardStep>();
    for (const s of WIZARD_STEPS) {
      if (activeJobs.some((j) => STEP_JOBS[s].includes(j.type) || j.type === "pipeline")) {
        if (s !== "input" && s !== "export") set.add(s);
      }
    }
    return set;
  }, [activeJobs]);

  if (view.isLoading) {
    return (
      <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-8 lg:grid-cols-[260px_1fr]">
        <Skeleton className="h-96" />
        <div className="grid gap-4">
          <Skeleton className="h-12 w-1/2" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }
  if (view.isError || !view.data) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert variant="destructive">
          <AlertTitle>Couldn&apos;t load this project</AlertTitle>
          <AlertDescription>
            <p>{describeError(view.error)}</p>
            <Button asChild variant="outline" size="sm" className="mt-2">
              <Link href="/">Back to projects</Link>
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const ctx: WizardCtx = {
    projectId,
    view: view.data,
    caps: capabilities,
    activeJobs,
    partials: events.partials,
    step,
    goTo,
  };
  const StepComponent = STEP_COMPONENTS[step];
  const building = activeJobs.find((j) => j.type === "pipeline") ?? null;
  const lastBuild = view.data.jobs.find((j) => j.type === "pipeline") ?? null;
  // Nothing could be read from the link and there are no photos to work from.
  const unreadable =
    !view.data.project.extractions.some((e) => e.title) &&
    !view.data.assets.some((a) => !a.discarded);

  return (
    <WizardProvider value={ctx}>
      <div className="min-h-screen">
        <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <Button variant="ghost" size="icon-sm" asChild>
                <Link href="/" aria-label="All projects">
                  <ArrowLeftIcon />
                </Link>
              </Button>
              <LogoMark className="hidden sm:inline-flex" />
              <span className="hidden text-muted-foreground sm:inline" aria-hidden="true">
                /
              </span>
              <span className="truncate text-sm font-medium">
                {view.data.project.brandKit?.selectedName ?? view.data.project.name}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <HeaderPreviewButton />
              <RunAllButton />
              <ThemeToggle />
            </div>
          </div>
        </header>
        <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 lg:grid-cols-[250px_minmax(0,1fr)] lg:gap-10">
          <aside className="min-w-0 lg:sticky lg:top-20 lg:self-start">
            <Stepper
              steps={view.data.project.steps}
              current={step}
              runningSteps={runningSteps}
              onSelect={goTo}
            />
            <div className="mt-6 hidden lg:block">
              <JobStrip jobs={activeJobs} />
            </div>
          </aside>
          <main id="main" tabIndex={-1} className="min-w-0 outline-none">
            <div className="mb-4 lg:hidden">
              <JobStrip jobs={activeJobs} />
            </div>
            {building && !peeking ? (
              <BuildingPanel job={building} demo={capabilities.aiProvider === "fixture"} />
            ) : (
              <>
                {!building && lastBuild?.status === "failed" && step !== "export" ? (
                  <BuildFailed
                    error={lastBuild.error}
                    projectId={projectId}
                    inputs={view.data.project.inputs}
                    unreadable={unreadable}
                    onAddPhotos={() => {
                      setFullForm(true);
                      show("input");
                    }}
                  />
                ) : null}
                {lastBuild?.status === "failed" &&
                unreadable &&
                step === "input" &&
                !fullForm ? null : (
                  <StepComponent />
                )}
              </>
            )}
          </main>
        </div>
      </div>
    </WizardProvider>
  );
}

const BUILD_STAGES: { key: string; label: string }[] = [
  { key: "extract", label: "Reading the product page" },
  { key: "analysis", label: "Understanding the product" },
  { key: "brand", label: "Creating the brand: name, colours, fonts, logo" },
  { key: "listing", label: "Writing the product listing and pricing" },
  { key: "images", label: "Cleaning and ordering the photos" },
  { key: "content", label: "Writing the homepage, pages and policies" },
];

/** Full-width progress while "Build my store" runs; the finished store opens on its own. */
function BuildingPanel({ job, demo }: { job: JobView; demo: boolean }) {
  const stage = job.step === "seo" ? "listing" : job.step;
  const current = Math.max(
    0,
    BUILD_STAGES.findIndex((s) => s.key === stage),
  );
  return (
    <section
      aria-labelledby="building-title"
      className="animate-fade-up mx-auto grid max-w-2xl gap-6 py-6"
    >
      <header>
        <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
          Usually about a minute
        </p>
        <h1 id="building-title" className="font-display text-4xl tracking-tight">
          Building your store
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          You can leave this page open. When it&apos;s done you&apos;ll see a preview of the store
          with everything ready to review.
        </p>
        {demo ? (
          <p className="mt-3 rounded-lg border bg-muted/50 px-3 py-2 text-sm">
            <strong>Template mode.</strong> The wording is filled in from templates using your
            product&apos;s details, not written by AI. The home page says how to turn AI writing on
            for free.
          </p>
        ) : null}
      </header>
      <div aria-live="polite">
        <Progress value={job.percent} aria-label="Store build progress" />
        <p className="mt-2 text-sm text-muted-foreground">
          {job.percent}% · {job.message}
        </p>
      </div>
      <ol className="grid gap-2">
        {BUILD_STAGES.map((s, i) => (
          <li
            key={s.key}
            className={cn(
              "flex items-center gap-3 rounded-lg border bg-card px-4 py-3 text-sm",
              i > current && "text-muted-foreground",
            )}
          >
            {i < current ? (
              <CheckIcon className="size-4 shrink-0 text-success" aria-label="Done" />
            ) : i === current ? (
              <Loader2Icon className="size-4 shrink-0 animate-spin text-ember" aria-label="Now" />
            ) : (
              <CircleDashedIcon className="size-4 shrink-0" aria-label="Waiting" />
            )}
            {s.label}
          </li>
        ))}
      </ol>
    </section>
  );
}

function BuildFailed({
  error,
  projectId,
  inputs,
  unreadable,
  onAddPhotos,
}: {
  error: string | null;
  /** True when nothing could be read from the link and there are no photos to work from. */
  unreadable: boolean;
  projectId: string;
  inputs: { urls: string[]; context: Record<string, unknown> };
  onAddPhotos: () => void;
}) {
  const start = useStartJob();
  const fileInput = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState<"shot" | "link" | null>(null);
  const [over, setOver] = useState(false);
  const busy = working !== null || start.isPending;

  const sendScreenshots = useCallback(
    async (files: File[]) => {
      const images = files.filter((f) => f.type.startsWith("image/")).slice(0, 4);
      if (!images.length) return setProblem("That isn't an image. Use a PNG or JPG screenshot.");
      setProblem(null);
      setWorking("shot");
      try {
        const body = new FormData();
        for (const f of images) body.append("files", f, f.name || "screenshot.png");
        await api(`/api/projects/${projectId}/screenshot`, { method: "POST", body });
        start.mutate({ path: "pipeline" });
      } catch (e) {
        setProblem(describeError(e));
      } finally {
        setWorking(null);
      }
    },
    [projectId, start],
  );

  // A screenshot is usually on the clipboard, so pasting anywhere on the page works too.
  useEffect(() => {
    if (!unreadable) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      e.preventDefault();
      void sendScreenshots(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [sendScreenshots, unreadable]);

  const swapLink = async () => {
    let ok = false;
    try {
      ok = ["http:", "https:"].includes(new URL(link.trim()).protocol);
    } catch {
      ok = false;
    }
    if (!ok) return setProblem("Paste the full product link, starting with https://");
    setProblem(null);
    setWorking("link");
    try {
      await api(`/api/projects/${projectId}`, {
        method: "PATCH",
        json: { inputs: { urls: [link.trim()], context: inputs.context } },
      });
      setLink("");
      start.mutate({ path: "pipeline" });
    } catch (e) {
      setProblem(describeError(e));
    } finally {
      setWorking(null);
    }
  };

  return (
    <section aria-labelledby="build-failed-heading" className="mb-8 rounded-2xl border bg-card p-6">
      <h2 id="build-failed-heading" className="text-lg font-semibold">
        {unreadable
          ? "This site wouldn't let us in. Send a screenshot instead."
          : "The build stopped before it finished"}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{error ?? "Something went wrong."}</p>
      {unreadable ? null : (
        <Button
          variant="ember"
          className="mt-4"
          disabled={busy}
          onClick={() => start.mutate({ path: "pipeline" })}
        >
          <WandSparklesIcon /> Continue the build
        </Button>
      )}
      <div className={unreadable ? "contents" : "hidden"}>
        <button
          type="button"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void sendScreenshots([...e.dataTransfer.files]);
          }}
          className={cn(
            "mt-5 flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors",
            "hover:border-ember hover:bg-ember/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            over ? "border-ember bg-ember/5" : "border-border",
          )}
        >
          {working === "shot" ? (
            <Loader2Icon className="size-6 animate-spin text-ember" aria-hidden="true" />
          ) : (
            <ImageUpIcon className="size-6 text-ember" aria-hidden="true" />
          )}
          <span className="font-medium">
            {working === "shot"
              ? "Reading your screenshot…"
              : "Upload a screenshot of the product page"}
          </span>
          <span className="max-w-md text-sm text-muted-foreground">
            Open the product in your browser, take a screenshot showing the photo, name and price,
            then click here, drop it, or paste it. We read the details and cut out the photo.
          </span>
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          className="sr-only"
          aria-label="Screenshot of the product page"
          tabIndex={-1}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            if (files.length) void sendScreenshots(files);
          }}
        />

        <form
          noValidate
          className="mt-5 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            void swapLink();
          }}
        >
          <Input
            type="url"
            inputMode="url"
            aria-label="Another link to the same product"
            placeholder="Or paste another link to the same product"
            value={link}
            maxLength={2000}
            onChange={(e) => setLink(e.target.value)}
          />
          <Button type="submit" variant="outline" disabled={busy || !link.trim()}>
            {working === "link" ? <Loader2Icon className="animate-spin" /> : null}
            Build from this link
          </Button>
        </form>
        {problem ? (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {problem}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => start.mutate({ path: "pipeline" })}
          >
            Try the same link again
          </Button>
          <Button size="sm" variant="ghost" onClick={onAddPhotos}>
            Add my own photos
          </Button>
        </div>
      </div>
    </section>
  );
}

function RunAllButton() {
  const start = useStartJob();
  return (
    <Button
      variant="ember"
      size="sm"
      onClick={() => start.mutate({ path: "pipeline" })}
      disabled={start.isPending}
      title="Run every generation step in order using the current inputs"
    >
      {start.isPending ? <Loader2Icon className="animate-spin" /> : <WandSparklesIcon />}
      <span className="hidden sm:inline">Rebuild everything</span>
      <span className="sm:hidden">Rebuild</span>
    </Button>
  );
}
