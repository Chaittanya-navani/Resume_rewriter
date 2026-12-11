"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  DEFAULT_MODEL_PREFERENCE,
  loadModelPreference as loadSavedModelPreference,
  saveModelPreference as saveModelPreferenceRequest,
} from "@/lib/modelPreference";
import { apiRequest } from "@/lib/apiClient.mjs";

const ModelPreferenceContext = createContext(null);

function getPreferenceStorage() {
  if (typeof window === "undefined") return null;

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function ModelPreferenceProvider({ children }) {
  const [modelPreference, setModelPreferenceState] = useState(
    DEFAULT_MODEL_PREFERENCE
  );
  const [preferenceReady, setPreferenceReady] = useState(false);
  const [preferenceError, setPreferenceError] = useState("");
  const [preferenceSaving, setPreferenceSaving] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setPreferenceReady(false);
    setPreferenceError("");

    loadSavedModelPreference(apiRequest, getPreferenceStorage())
      .then((preference) => {
        if (!active) return;
        setModelPreferenceState(preference);
        setPreferenceReady(true);
      })
      .catch((error) => {
        console.error("Unable to load the saved model preference:", error);
        if (!active) return;
        setPreferenceError(
          error.message || "Unable to load your saved model preference."
        );
      });

    return () => {
      active = false;
    };
  }, [loadAttempt]);

  const setModelPreference = useCallback(async (value) => {
    setPreferenceSaving(true);
    setPreferenceError("");
    try {
      const savedPreference = await saveModelPreferenceRequest(
        apiRequest,
        getPreferenceStorage(),
        value
      );
      setModelPreferenceState(savedPreference);
      return true;
    } catch (error) {
      console.error("Unable to save the model preference:", error);
      setPreferenceError(
        error.message || "Unable to save your model preference."
      );
      return false;
    } finally {
      setPreferenceSaving(false);
    }
  }, []);

  const retryPreferenceLoad = useCallback(() => {
    setLoadAttempt((attempt) => attempt + 1);
  }, []);

  const contextValue = useMemo(
    () => ({
      modelPreference,
      setModelPreference,
      preferenceReady,
      preferenceError,
      preferenceSaving,
      retryPreferenceLoad,
    }),
    [
      modelPreference,
      setModelPreference,
      preferenceReady,
      preferenceError,
      preferenceSaving,
      retryPreferenceLoad,
    ]
  );

  return (
    <ModelPreferenceContext.Provider value={contextValue}>
      {children}
    </ModelPreferenceContext.Provider>
  );
}

export function useModelPreference() {
  const context = useContext(ModelPreferenceContext);
  if (!context) {
    throw new Error(
      "useModelPreference must be used within ModelPreferenceProvider"
    );
  }
  return context;
}
