"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowRightIcon,
  ImageIcon,
  LinkIcon,
  Loader2Icon,
  PackageCheckIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { api, describeError } from "@/lib/client/api";
import type { PublicCapabilities } from "@/lib/config";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand-constants";
import { LogoMark } from "./logo-mark";
import { ThemeToggle } from "./theme-toggle";

interface ProjectRow {
  id: string;
  name: string;
  status: string;
  updatedAt: string;
  brandName: string | null;
  title: string | null;
  steps: Record<string, { status: string }>;
}

export function HomeScreen({ capabilities }: { capabilities: PublicCapabilities }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [rights, setRights] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<{ projects: ProjectRow[] }>("/api/projects"),
  });
  const create = useMutation({
    mutationFn: (body: { url?: string; rightsAccepted?: boolean }) =>
      api<{ project: { id: string }; job: { id: string } | null }>("/api/projects", {
        method: "POST",
        json: body,
      }),
    onSuccess: (d) => router.push(`/projects/${d.project.id}`),
    onError: (e) => toast.error(describeError(e)),
  });
  const build = () => {
    const link = url.trim();
    let ok = false;
    try {
      ok = ["http:", "https:"].includes(new URL(link).protocol);
    } catch {
      ok = false;
    }
    if (!ok) return setProblem("Paste the full product link, starting with https://");
    if (!rights)
      return setProblem("Confirm you have the right to use this product's images and details.");
    setProblem(null);
    create.mutate({ url: link, rightsAccepted: true });
  };
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/projects/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Project deleted");
      void projects.refetch();
    },
    onError: (e) => toast.error(describeError(e)),
  });

  return (
    <div className="bg-grain min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
        <LogoMark />
        <nav className="flex items-center gap-1" aria-label="Utilities">
          {capabilities.isDev && (
            <Button variant="ghost" size="sm" asChild>
              <Link href="/admin/runs">Debug runs</Link>
            </Button>
          )}
          <ThemeToggle />
        </nav>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
        <section className="grid gap-10 py-10 md:grid-cols-[1.2fr_1fr] md:py-16">
          <div className="animate-fade-up">
            <Badge variant="ember" className="mb-5">
              <SparklesIcon /> Product in, store out
            </Badge>
            <h1 className="font-display text-5xl leading-[1.02] tracking-tight sm:text-6xl">
              Found a product?
              <br />
              <span className="text-muted-foreground">Ship the store.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg text-muted-foreground">
              {APP_TAGLINE} Paste a product link. {APP_NAME} builds the brand, listing, images,
              pages and a ready-to-upload theme, and you review every word before it goes anywhere.
            </p>
            <ul className="mt-6 grid gap-2 text-sm text-muted-foreground sm:grid-cols-3">
              <li className="flex items-center gap-2">
                <LinkIcon className="size-4 text-ember" /> Link or photos
              </li>
              <li className="flex items-center gap-2">
                <ImageIcon className="size-4 text-ember" /> Cleaned images
              </li>
              <li className="flex items-center gap-2">
                <PackageCheckIcon className="size-4 text-ember" /> Import-ready ZIP
              </li>
            </ul>
          </div>
          <Card className="animate-fade-up self-start p-6 [animation-delay:80ms]">
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                build();
              }}
              className="grid gap-4"
            >
              <div>
                <h2 className="text-lg font-semibold">Build a store from a product</h2>
                <p className="text-sm text-muted-foreground">
                  Paste a product link. You get a brand, listing, pages and theme to review in about
                  a minute.
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="product-url">Product link</Label>
                <Input
                  id="product-url"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  value={url}
                  maxLength={2000}
                  placeholder="https://supplier.example.com/products/…"
                  aria-invalid={problem ? true : undefined}
                  aria-describedby={problem ? "quick-start-problem" : undefined}
                  onChange={(e) => setUrl(e.target.value)}
                />
              </div>
              <div className="flex items-start gap-2">
                <Checkbox
                  id="quick-rights"
                  checked={rights}
                  onCheckedChange={(v) => setRights(v === true)}
                  className="mt-0.5"
                />
                <label htmlFor="quick-rights" className="text-sm">
                  I have the right to use this product&apos;s images and information.
                </label>
              </div>
              {problem ? (
                <p id="quick-start-problem" role="alert" className="text-sm text-destructive">
                  {problem}
                </p>
              ) : null}
              <Button type="submit" variant="ember" size="lg" disabled={create.isPending}>
                {create.isPending ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />}
                Build my store
              </Button>
              <button
                type="button"
                className="justify-self-start text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
                disabled={create.isPending}
                onClick={() => create.mutate({})}
              >
                Start with photos or more options instead
              </button>
            </form>
            {capabilities.aiProvider === "claude-code" ? (
              <p className="mt-5 text-xs text-muted-foreground">
                AI writing runs through Claude Code on this computer with your Claude plan. No API
                key, no extra charge.
              </p>
            ) : capabilities.aiProvider === "api" ? null : (
              <Alert variant="warning" className="mt-5">
                <SparklesIcon />
                <AlertTitle>
                  {capabilities.aiProvider === "fixture"
                    ? "Template mode: the AI isn't writing yet"
                    : "AI writing isn't set up yet"}
                </AlertTitle>
                <AlertDescription>
                  <p>
                    {capabilities.aiProvider === "fixture"
                      ? "Stores are filled in from templates using your product's details. "
                      : "Reading pages, uploads and image clean-up work without it. "}
                    {capabilities.claudeCodeInstalled ? (
                      <>
                        Claude Code is installed here, so AI writing is free with your Claude plan:
                        set <code>AI_MODE=claude-code</code> in <code>.env.local</code> and restart.
                      </>
                    ) : (
                      <>
                        For AI writing at no extra charge, install Claude Code, sign in with your
                        Claude plan, set <code>AI_MODE=claude-code</code> in <code>.env.local</code>{" "}
                        and restart. An <code>ANTHROPIC_API_KEY</code> works too, billed per use.
                      </>
                    )}
                  </p>
                </AlertDescription>
              </Alert>
            )}
          </Card>
        </section>

        <section aria-labelledby="projects-heading" className="mt-4">
          <h2
            id="projects-heading"
            className="mb-4 text-sm font-medium tracking-wide text-muted-foreground uppercase"
          >
            Your projects
          </h2>
          {projects.isLoading ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-28" />
              ))}
            </div>
          ) : projects.isError ? (
            <Alert variant="destructive">
              <AlertTitle>Couldn&apos;t load projects</AlertTitle>
              <AlertDescription>{describeError(projects.error)}</AlertDescription>
            </Alert>
          ) : projects.data?.projects.length ? (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {projects.data.projects.map((p) => {
                const done = Object.values(p.steps).filter((s) => s.status === "ready").length;
                return (
                  <li key={p.id}>
                    <Card className="group relative gap-3 p-5 transition-shadow hover:shadow-md">
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          href={`/projects/${p.id}`}
                          className="font-medium after:absolute after:inset-0 focus-visible:outline-none"
                        >
                          {p.brandName ?? p.name}
                        </Link>
                        <Badge variant={p.status === "exported" ? "success" : "secondary"}>
                          {p.status}
                        </Badge>
                      </div>
                      <p className="line-clamp-1 text-sm text-muted-foreground">
                        {p.title ?? "No listing yet"}
                      </p>
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>
                          {done}/7 steps ready · {new Date(p.updatedAt).toLocaleDateString()}
                        </span>
                        <span className="relative z-10 flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Delete ${p.name}`}
                            onClick={() => {
                              if (confirm(`Delete "${p.name}" and all its files?`))
                                remove.mutate(p.id);
                            }}
                          >
                            <Trash2Icon />
                          </Button>
                          <ArrowRightIcon className="size-4 transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Card className="items-center p-10 text-center text-sm text-muted-foreground">
              No stores yet. Paste a product link above to build your first one.
            </Card>
          )}
        </section>
      </main>
    </div>
  );
}
