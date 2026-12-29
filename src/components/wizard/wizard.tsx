"use client";
import {
  ArrowLeftIcon,
  CheckIcon,
  CircleDashedIcon,
  Loader2Icon,
  WandSparklesIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { LogoMark } from "@/components/app/logo-mark";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { useProjectEvents, useProjectView } from "@/hooks/use-project";
import type { PublicCapabilities } from "@/lib/config";
import { describeError } from "@/lib/client/api";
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
              <BuildingPanel job={building} />
            ) : (
              <>
                {!building && lastBuild?.status === "failed" && step !== "export" ? (
                  <BuildFailed error={lastBuild.error} />
                ) : null}
                <StepComponent />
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
function BuildingPanel({ job }: { job: JobView }) {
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

function BuildFailed({ error }: { error: string | null }) {
  const start = useStartJob();
  return (
    <Alert variant="destructive" className="mb-6">
      <AlertTitle>The store build stopped before it finished</AlertTitle>
      <AlertDescription>
        <p>{error ?? "Something went wrong."}</p>
        <p>Anything already generated is kept. Fix the problem if there is one, then continue.</p>
        <Button
          size="sm"
          variant="outline"
          className="mt-1"
          disabled={start.isPending}
          onClick={() => start.mutate({ path: "pipeline" })}
        >
          <WandSparklesIcon /> Try again
        </Button>
      </AlertDescription>
    </Alert>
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
