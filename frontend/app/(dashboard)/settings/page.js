"use client";

import { Check, Sparkles } from "lucide-react";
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
    description: "Recommended for resume rewriting",
  },
  {
    value: "chatgpt",
    name: "ChatGPT",
    description: "OpenAI GPT-4o",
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

  return (
    <section className="mx-auto w-full max-w-4xl space-y-6">
      <header className="rounded-2xl border border-indigo-100 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-indigo-50 p-3 text-indigo-600">
            <Sparkles aria-hidden="true" className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Settings</h1>
            <p className="mt-1 text-sm text-gray-500">
              Choose the AI model used for resume rewrites.
            </p>
          </div>
        </div>
      </header>

      <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm sm:p-8">
        <h2 className="text-lg font-semibold text-gray-900">AI model</h2>

        {!preferenceReady ? (
          preferenceError ? (
            <div className="mt-6">
              <p role="alert" className="text-sm text-red-600">
                {preferenceError}
              </p>
              <button
                type="button"
                onClick={retryPreferenceLoad}
                className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-700"
              >
                Retry
              </button>
            </div>
          ) : (
            <p role="status" className="mt-6 text-sm text-gray-500">
              Loading your saved model preference...
            </p>
          )
        ) : (
          <RadioGroup
            aria-label="AI model"
            value={modelPreference}
            onValueChange={setModelPreference}
            disabled={preferenceSaving}
            className="mt-6 grid gap-3 sm:grid-cols-2"
          >
            {modelOptions.map((option) => {
              const selected = modelPreference === option.value;
              return (
                <Label
                  key={option.value}
                  htmlFor={`model-${option.value}`}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${
                    selected
                      ? "border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500"
                      : "border-gray-200 hover:border-indigo-200 hover:bg-gray-50"
                  }`}
                >
                  <RadioGroupItem
                    id={`model-${option.value}`}
                    value={option.value}
                    className="mt-1"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2 font-semibold text-gray-900">
                      {option.name}
                      {selected && (
                        <Check
                          aria-label="Selected"
                          className="h-4 w-4 shrink-0 text-indigo-600"
                        />
                      )}
                    </span>
                    <span className="mt-1 block text-sm font-normal text-gray-500">
                      {option.description}
                    </span>
                  </span>
                </Label>
              );
            })}
          </RadioGroup>
        )}

        {preferenceReady && preferenceSaving && (
          <p role="status" className="mt-4 text-sm text-gray-500">
            Saving your preference...
          </p>
        )}

        {preferenceReady && preferenceError && (
          <p role="alert" className="mt-4 text-sm text-red-600">
            {preferenceError}
          </p>
        )}
      </div>
    </section>
  );
}
