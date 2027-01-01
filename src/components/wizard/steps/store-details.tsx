"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2Icon, Loader2Icon, StoreIcon, WandSparklesIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { projectKey } from "@/hooks/use-project";
import { api, describeError } from "@/lib/client/api";
import {
  STORE_DETAIL_FIELDS,
  hasStoreDetails,
  openPlaceholders,
  openPolicyQuestions,
  suggestedDetails,
} from "@/lib/content/store-details";
import type { ProjectView } from "@/lib/db/views";
import type { StoreDetails } from "@/lib/schemas";
import { useWizard } from "../context";
import { Field, fieldAria } from "../field";

/** Typical small-store terms, offered as a one-click starting point (never applied silently). */
const COMMON_TERMS: Partial<StoreDetails> = {
  processingTime: "1–2 business days",
  deliveryTime: "5–8 business days",
  returnWindowDays: "30",
};

/**
 * One form for the business details that pages and policies need. Saving writes each answer
 * everywhere its placeholder appears, which is what clears the "placeholders" checklist item.
 */
export function StoreDetailsCard() {
  const { view, projectId, goTo } = useWizard();
  const qc = useQueryClient();
  const { project } = view;
  const content = project.content;
  const saved = project.inputs.store;
  const initial = useMemo(
    () =>
      suggestedDetails(saved, {
        storeName: content?.settings.storeName || project.brandKit?.selectedName || "",
        shippingOrigin: project.inputs.context.shippingOrigin,
        market: project.inputs.context.targetMarket,
      }),
    [saved, content?.settings.storeName, project.brandKit?.selectedName, project.inputs.context],
  );
  const [values, setValues] = useState<StoreDetails>(initial);
  const [ackRest, setAckRest] = useState(content?.placeholdersAcknowledged ?? false);
  const open = content ? openPlaceholders(content) : [];
  const returnQuestions = content
    ? openPolicyQuestions(content, saved, { currency: project.inputs.context.currency })
    : [];
  const done =
    hasStoreDetails(saved) &&
    returnQuestions.length === 0 &&
    (open.length === 0 || content?.placeholdersAcknowledged);
  const [editing, setEditing] = useState(false);

  const save = useMutation({
    mutationFn: () =>
      api<{ project: ProjectView["project"] }>(`/api/projects/${projectId}/store-details`, {
        method: "POST",
        json: { details: values, acknowledgeRest: ackRest },
      }),
    onSuccess: (d) => {
      const left = d.project.content ? openPlaceholders(d.project.content).length : 0;
      const filled = Math.max(0, open.length - left);
      toast.success(
        filled
          ? `Filled ${filled} placeholder${filled === 1 ? "" : "s"} across your store`
          : "Store details saved",
      );
      setEditing(false);
      void qc.invalidateQueries({ queryKey: projectKey(projectId) });
    },
    onError: (e) => toast.error("Couldn't save", { description: describeError(e) }),
  });

  if (!content) return null;

  if (done && !editing) {
    return (
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div className="grid gap-1.5">
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2Icon className="size-5 text-success" aria-hidden="true" /> Store details
              added
            </CardTitle>
            <CardDescription>
              {open.length
                ? `Your details are in your pages and policies. ${open.length} smaller item${open.length === 1 ? "" : "s"} left to fill in Shopify before launch.`
                : "Your contact details and shipping and return terms are in every page and policy."}
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            Edit details
          </Button>
        </CardHeader>
      </Card>
    );
  }

  const emptyTerms = (Object.keys(COMMON_TERMS) as (keyof StoreDetails)[]).filter(
    (k) => !values[k].trim(),
  );
  return (
    <Card className="border-ember/40">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <StoreIcon className="size-5" aria-hidden="true" /> Add your store details
          </CardTitle>
          {open.length ? <Badge variant="ember">{open.length} blanks to fill</Badge> : null}
        </div>
        <CardDescription>
          Your pages and policies have blanks like [SUPPORT EMAIL] and [RETURN WINDOW]. Answer once
          here and every one of them is filled in. Leave anything you don&apos;t know yet.
          {returnQuestions.length
            ? ` Your policies can't go live until you answer these, because only you can decide them: ${returnQuestions.join(", ").toLowerCase()}.`
            : ""}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {STORE_DETAIL_FIELDS.map((f) => {
              const id = `store-${f.key}`;
              return (
                <Field
                  key={f.key}
                  id={id}
                  label={f.label}
                  help={f.help}
                  className={f.wide ? "sm:col-span-2" : undefined}
                >
                  {f.options ? (
                    <select
                      {...fieldAria(id)}
                      className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      value={values[f.key]}
                      onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                    >
                      {f.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <Input
                      {...fieldAria(id)}
                      type={f.inputMode === "email" ? "email" : "text"}
                      inputMode={f.inputMode}
                      autoComplete="off"
                      placeholder={f.placeholder}
                      value={values[f.key]}
                      onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                    />
                  )}
                </Field>
              );
            })}
          </div>
          {emptyTerms.length ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 p-3 text-sm">
              <span className="text-muted-foreground">
                Not sure about shipping and return terms yet?
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setValues((v) => ({
                    ...v,
                    ...Object.fromEntries(emptyTerms.map((k) => [k, COMMON_TERMS[k]])),
                  }))
                }
              >
                <WandSparklesIcon /> Use common terms (1–2 day processing, 5–8 day delivery, 30-day
                returns)
              </Button>
              <span className="text-xs text-muted-foreground">
                Only keep them if you can really deliver on them.
              </span>
            </div>
          ) : null}
          {open.length ? (
            <div className="flex items-start gap-2">
              <Checkbox
                id="store-ack-rest"
                checked={ackRest}
                onCheckedChange={(v) => setAckRest(v === true)}
                className="mt-0.5"
              />
              <label htmlFor="store-ack-rest" className="text-sm">
                I&apos;ll fill anything still blank after this in Shopify before my store goes live.{" "}
                <button
                  type="button"
                  className="underline underline-offset-2"
                  onClick={() => goTo("content")}
                >
                  See every blank
                </button>
              </label>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="ember" disabled={save.isPending}>
              {save.isPending ? <Loader2Icon className="animate-spin" /> : <CheckCircle2Icon />}
              Save and fill in my store
            </Button>
            {editing ? (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
