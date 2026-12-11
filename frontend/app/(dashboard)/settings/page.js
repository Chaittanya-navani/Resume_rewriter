"use client";

import { useEffect, useState } from "react";
import {
  Check,
  RotateCcw,
  Save,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  RadioGroup,
  RadioGroupItem,
} from "@/components/ui/radio-group";
import { useModelPreference } from "@/components/ModelPreferenceProvider";

const modelOptions = [
  {
    value: "gemini",
    name: "Google Gemini",
    description:
      "Fast, capable writing assistance for tailored resume rewrites.",
    icon: Sparkles,
    recommended: true,
  },
  {
    value: "chatgpt",
    name: "ChatGPT",
    description: "A versatile model for clear, polished professional language.",
    icon: WandSparkles,
    recommended: false,
  },
];

export default function SettingsPage() {
  const {
    modelPreference,
    setModelPreference,
    preferenceReady,
    preferenceError,
    preferenceSaving,
    retryPreferenceLoad,
  } = useModelPreference();
  const [draft, setDraft] = useState(modelPreference);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const dirty = preferenceReady && draft !== modelPreference;
  const isSaving = saving || preferenceSaving;

  useEffect(() => {
    setDraft(modelPreference);
  }, [modelPreference]);

  useEffect(() => {
    if (!dirty) return undefined;
    const handleBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [dirty]);

  const save = async () => {
    if (!dirty || isSaving) return;
    setSaving(true);
    setSaveError("");
    try {
      const didSave = await setModelPreference(draft);
      if (didSave) {
        toast.success("Your AI preference has been saved.");
      } else {
        setSaveError("Unable to save your preference. Please try again.");
      }
    } catch (error) {
      setSaveError(error.message || "Unable to save your preference.");
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    setDraft(modelPreference);
    setSaveError("");
    toast("Changes discarded.");
  };

  const handlePreferenceChange = (value) => {
    setDraft(value);
    setSaveError("");
  };

  const saveFailureMessage = preferenceError || saveError;

  return (
    <section
      className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-28"
      data-testid="settings-page"
    >
      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          Settings
        </h1>
      </header>

      <section
        className="rounded-xl border border-border bg-card p-5 shadow-card sm:p-7"
        aria-labelledby="model-heading"
      >
        <div className="flex items-start gap-3 border-b border-border pb-5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-primary">
            <Sparkles aria-hidden="true" className="size-5" />
          </span>
          <div>
            <h2
              id="model-heading"
              className="font-semibold text-foreground"
            >
              AI writing model
            </h2>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">
              Your selection is used for future resume rewrites.
            </p>
          </div>
        </div>

        {!preferenceReady ? (
          preferenceError ? (
            <div className="py-8 text-center">
              <p role="alert" className="text-sm text-destructive">
                {preferenceError}
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-4"
                onClick={retryPreferenceLoad}
                data-testid="settings-retry"
              >
                Try again
              </Button>
            </div>
          ) : (
            <div
              role="status"
              aria-label="Loading saved preference"
              className="flex flex-col gap-3 py-6"
            >
              <div className="h-24 animate-pulse rounded-xl bg-muted" />
              <div className="h-24 animate-pulse rounded-xl bg-muted" />
              <p className="text-center text-sm text-muted-foreground">
                Loading your saved preference…
              </p>
            </div>
          )
        ) : (
          <RadioGroup
            aria-label="AI model"
            value={draft}
            onValueChange={handlePreferenceChange}
            disabled={isSaving}
            className="mt-5 grid gap-3 md:grid-cols-2"
            data-testid="model-options"
          >
            {modelOptions.map(
              ({ value, name, description, icon: Icon, recommended }) => {
                const selected = draft === value;
                return (
                  <Label
                    key={value}
                    htmlFor={`model-${value}`}
                    data-testid={`model-option-${value}`}
                    className={`relative flex min-h-36 cursor-pointer items-start gap-4 rounded-xl border p-5 transition duration-150 ${
                      selected
                        ? "border-primary bg-accent/60 ring-2 ring-primary/15"
                        : "border-border hover:border-slate-300 hover:bg-muted/40"
                    }`}
                  >
                    <RadioGroupItem
                      id={`model-${value}`}
                      value={value}
                      className="sr-only"
                    />
                    <span
                      className={`grid size-11 shrink-0 place-items-center rounded-xl ${
                        selected
                          ? "bg-primary text-white"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      <Icon aria-hidden="true" className="size-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
                        {name}
                        {recommended && (
                          <span className="rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-success">
                            Recommended
                          </span>
                        )}
                      </span>
                      <span className="mt-2 block text-sm leading-5 text-muted-foreground">
                        {description}
                      </span>
                    </span>
                    <span
                      className={`grid size-5 shrink-0 place-items-center rounded-full border ${
                        selected
                          ? "border-primary bg-primary text-white"
                          : "border-input"
                      }`}
                    >
                      {selected && (
                        <Check aria-hidden="true" className="size-3.5" />
                      )}
                    </span>
                  </Label>
                );
              }
            )}
          </RadioGroup>
        )}

        {preferenceReady && saveFailureMessage && (
          <p
            role="alert"
            className="mt-4 text-sm text-destructive"
            data-testid="settings-save-error"
          >
            {saveFailureMessage}
          </p>
        )}
      </section>

      {dirty && (
        <div
          className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card/95 px-4 py-3 shadow-[0_-8px_24px_-20px_rgb(15_23_42_/_0.35)] backdrop-blur sm:px-8"
          data-testid="settings-save-bar"
        >
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
            <p className="text-sm font-medium text-foreground">
              You have unsaved changes
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={reset}
                disabled={isSaving}
                data-testid="settings-reset"
              >
                <RotateCcw aria-hidden="true" className="mr-2 size-4" />
                Reset
              </Button>
              <Button
                type="button"
                onClick={save}
                disabled={isSaving}
                data-testid="settings-save"
              >
                <Save aria-hidden="true" className="mr-2 size-4" />
                {isSaving ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
