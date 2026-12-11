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
  readModelPreference,
  writeModelPreference,
} from "@/lib/modelPreference";

const ModelPreferenceContext = createContext(null);

export function ModelPreferenceProvider({ children }) {
  const [modelPreference, setModelPreferenceState] = useState(
    DEFAULT_MODEL_PREFERENCE
  );
  const [preferenceReady, setPreferenceReady] = useState(false);
  const [preferenceError, setPreferenceError] = useState("");

  useEffect(() => {
    try {
      setModelPreferenceState(readModelPreference(window.localStorage));
    } catch (error) {
      console.error("Unable to read the saved model preference:", error);
      setPreferenceError("Unable to read the saved model preference.");
    } finally {
      setPreferenceReady(true);
    }
  }, []);

  const setModelPreference = useCallback((value) => {
    try {
      writeModelPreference(window.localStorage, value);
      setModelPreferenceState(value);
      setPreferenceError("");
      return true;
    } catch (error) {
      console.error("Unable to save the model preference:", error);
      setPreferenceError("Unable to save your model preference.");
      return false;
    }
  }, []);

  const contextValue = useMemo(
    () => ({
      modelPreference,
      setModelPreference,
      preferenceReady,
      preferenceError,
    }),
    [modelPreference, setModelPreference, preferenceReady, preferenceError]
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
