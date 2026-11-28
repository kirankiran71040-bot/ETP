import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { usePlant } from './PlantContext';
import {
  OperatorLogAnalysis,
  ParsedAutomationAction,
  parseOperatorLog,
} from '../services/operatorLogParser';

export type AutomationFormKind = ParsedAutomationAction['formKind'] | 'volume_batch';

export interface AutomationSubmitResult {
  ok: boolean;
  conflict?: boolean;
  message: string;
  createdId?: number | string;
}

export interface AutomationFormHandler {
  setField: (fieldId: string, value: string | boolean) => void;
  submit: () => Promise<AutomationSubmitResult>;
  switchTab?: (tab: string) => void;
}

export interface AutomationCursorState {
  visible: boolean;
  x: number;
  y: number;
  clicking: boolean;
  label: string;
  activeFieldId: string | null;
}

export interface AutomationExecutionLog {
  id: string;
  actionTitle: string;
  moduleTitle: string;
  route: string;
  status: 'pending' | 'running' | 'saved' | 'filled' | 'duplicate' | 'error';
  detail: string;
}

export type AutomationRunState = 'idle' | 'analyzing' | 'running' | 'completed' | 'stopped' | 'error';
export type AutoSubmitMode = 'auto_submit' | 'fill_only';

interface AutomationContextValue {
  isIntakeOpen: boolean;
  setIsIntakeOpen: React.Dispatch<React.SetStateAction<boolean>>;
  draftLog: string;
  setDraftLog: React.Dispatch<React.SetStateAction<string>>;
  analysis: OperatorLogAnalysis | null;
  runState: AutomationRunState;
  autoSubmitMode: AutoSubmitMode;
  setAutoSubmitMode: React.Dispatch<React.SetStateAction<AutoSubmitMode>>;
  cursor: AutomationCursorState;
  executionLogs: AutomationExecutionLog[];
  analyzeDraft: (customText?: string) => Promise<OperatorLogAnalysis>;
  runLiveAutomation: (customText?: string) => Promise<void>;
  stopAutomation: () => void;
  clearResults: () => void;
  registerHandler: (formKind: AutomationFormKind, handlerRef: React.MutableRefObject<AutomationFormHandler>) => () => void;
}

const DEFAULT_CURSOR: AutomationCursorState = {
  visible: false,
  x: 120,
  y: 120,
  clicking: false,
  label: '',
  activeFieldId: null,
};

const AutomationContext = createContext<AutomationContextValue | null>(null);

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Automation stopped by operator'));
      return;
    }
    const timer = window.setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      cleanup();
      reject(new Error('Automation stopped by operator'));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function waitForElement(id: string, timeoutMs: number, signal: AbortSignal): Promise<HTMLElement | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (signal.aborted) throw new Error('Automation stopped by operator');
    const el = document.getElementById(id);
    if (el) return el;
    await sleep(60, signal);
  }
  return null;
}

export function AutomationProvider({ children }: { children: React.ReactNode }) {
  const { activePlantId } = usePlant();
  const navigate = useNavigate();
  const location = useLocation();
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;

  const [isIntakeOpen, setIsIntakeOpen] = useState(false);
  const [draftLog, setDraftLog] = useState('');
  const [analysis, setAnalysis] = useState<OperatorLogAnalysis | null>(null);
  const [runState, setRunState] = useState<AutomationRunState>('idle');
  const [autoSubmitMode, setAutoSubmitMode] = useState<AutoSubmitMode>('auto_submit');
  const [cursor, setCursor] = useState<AutomationCursorState>(DEFAULT_CURSOR);
  const [executionLogs, setExecutionLogs] = useState<AutomationExecutionLog[]>([]);

  const handlersRef = useRef<Map<AutomationFormKind, React.MutableRefObject<AutomationFormHandler>>>(new Map());
  const abortRef = useRef<AbortController | null>(null);
  const activeElementRef = useRef<HTMLElement | null>(null);

  const clearActiveHighlight = useCallback(() => {
    if (activeElementRef.current) {
      activeElementRef.current.removeAttribute('data-auto-active');
      activeElementRef.current = null;
    }
  }, []);

  const registerHandler = useCallback(
    (formKind: AutomationFormKind, handlerRef: React.MutableRefObject<AutomationFormHandler>) => {
      handlersRef.current.set(formKind, handlerRef);
      return () => {
        if (handlersRef.current.get(formKind) === handlerRef) {
          handlersRef.current.delete(formKind);
        }
      };
    },
    []
  );

  const analyzeDraft = useCallback(
    async (customText?: string): Promise<OperatorLogAnalysis> => {
      const sourceText = customText !== undefined ? customText : draftLog;
      const [cfg, stg] = await Promise.all([
        apiFetch<{ stages?: any[]; streams?: any[] }>(`/configurations?plantId=${activePlantId}`),
        apiFetch<{ storageLocations?: any[] }>(`/storage?plantId=${activePlantId}`),
      ]);
      const parsed = parseOperatorLog(sourceText, {
        stages: cfg.stages || [],
        streams: cfg.streams || [],
        storages: stg.storageLocations || [],
      });
      setAnalysis(parsed);
      return parsed;
    },
    [activePlantId, draftLog]
  );

  const waitForHandler = useCallback(
    async (formKind: AutomationFormKind, timeoutMs: number, signal: AbortSignal) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (signal.aborted) throw new Error('Automation stopped by operator');
        const hRef = handlersRef.current.get(formKind);
        if (hRef?.current) return hRef;
        await sleep(60, signal);
      }
      return null;
    },
    []
  );

  const moveCursorTo = useCallback(
    async (elementId: string, label: string, signal: AbortSignal): Promise<HTMLElement | null> => {
      const el = await waitForElement(elementId, 3200, signal);
      if (!el) return null;

      clearActiveHighlight();
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      await sleep(220, signal);

      const rect = el.getBoundingClientRect();
      const targetX = Math.max(16, Math.min(window.innerWidth - 24, rect.left + Math.min(rect.width * 0.65, 130)));
      const targetY = Math.max(16, Math.min(window.innerHeight - 24, rect.top + rect.height / 2));

      setCursor({
        visible: true,
        x: targetX,
        y: targetY,
        clicking: false,
        label,
        activeFieldId: elementId,
      });

      el.setAttribute('data-auto-active', 'true');
      activeElementRef.current = el;
      await sleep(310, signal);
      return el;
    },
    [clearActiveHighlight]
  );

  const flashClickOnCursor = useCallback(async (signal: AbortSignal) => {
    setCursor((c) => ({ ...c, clicking: true }));
    await sleep(160, signal);
    setCursor((c) => ({ ...c, clicking: false }));
  }, []);

  const stopAutomation = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    clearActiveHighlight();
    setCursor(DEFAULT_CURSOR);
    setRunState('stopped');
  }, [clearActiveHighlight]);

  const clearResults = useCallback(() => {
    setAnalysis(null);
    setExecutionLogs([]);
    setRunState('idle');
    clearActiveHighlight();
    setCursor(DEFAULT_CURSOR);
  }, [clearActiveHighlight]);

  const runLiveAutomation = useCallback(
    async (customText?: string) => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;
      const { signal } = controller;

      setRunState('analyzing');
      setExecutionLogs([]);
      clearActiveHighlight();

      let parsed: OperatorLogAnalysis;
      try {
        parsed = await analyzeDraft(customText);
      } catch (err: any) {
        setRunState('error');
        setExecutionLogs([
          {
            id: 'err-parse',
            actionTitle: 'Analyze Operator Input',
            moduleTitle: 'Intake Engine',
            route: pathnameRef.current,
            status: 'error',
            detail: err?.message || 'Failed to load plant configuration.',
          },
        ]);
        return;
      }

      if (parsed.actions.length === 0) {
        setRunState('completed');
        return;
      }

      setRunState('running');
      setExecutionLogs(
        parsed.actions.map((a) => ({
          id: a.id,
          actionTitle: a.actionTitle,
          moduleTitle: a.moduleTitle,
          route: a.route,
          status: 'pending',
          detail: a.summary,
        }))
      );

      let lastCreatedSampleId: string | null = null;

      try {
        for (const action of parsed.actions) {
          if (signal.aborted) break;

          setExecutionLogs((prev) =>
            prev.map((l) => (l.id === action.id ? { ...l, status: 'running', detail: `Navigating to ${action.moduleTitle}...` } : l))
          );

          if (pathnameRef.current !== action.route) {
            setCursor((c) => ({
              ...c,
              visible: true,
              label: `Opening ${action.moduleTitle}...`,
            }));
            navigate(action.route);
            await sleep(280, signal);
          }

          const handlerRef = await waitForHandler(action.formKind, 4000, signal);
          if (!handlerRef) {
            setExecutionLogs((prev) =>
              prev.map((l) =>
                l.id === action.id
                  ? { ...l, status: 'error', detail: `Form bridge not ready on ${action.route}.` }
                  : l
              )
            );
            continue;
          }

          // Auto-create initial sludge batch if Volume Reduction has zero batches yet
          if (action.formKind === 'volume_stage') {
            await waitForElement('bch-vol', 2500, signal);
            if (!document.getElementById('st-type') && document.getElementById('bch-submit-btn')) {
              const batchHandlerRef = await waitForHandler('volume_batch', 2000, signal);
              const befField = action.fields.find((f) => f.fieldId === 'st-bef');
              if (batchHandlerRef && befField) {
                await moveCursorTo('bch-vol', `Creating batch (${befField.value} L)...`, signal);
                batchHandlerRef.current.setField('bch-vol', befField.value);
                await sleep(220, signal);
                await moveCursorTo('bch-submit-btn', 'Creating Handling Batch...', signal);
                await flashClickOnCursor(signal);
                await batchHandlerRef.current.submit();
                clearActiveHighlight();
                await waitForElement('st-type', 3000, signal);
              }
            }
          }

          // Switch tabs on Characterisation Method B before touching fields
          if (action.formKind === 'raw_settling') {
            await moveCursorTo('raw-tab-settling', 'Selecting Settling Test tab', signal);
            await flashClickOnCursor(signal);
            handlerRef.current.switchTab?.('settling');
            await sleep(160, signal);
          } else if (action.formKind === 'raw_moisture') {
            await moveCursorTo('raw-tab-moisture', 'Selecting Moisture/TS Test tab', signal);
            await flashClickOnCursor(signal);
            handlerRef.current.switchTab?.('moisture_ts');
            await sleep(160, signal);
          }

          // Bind newly created sample ID to subsequent lab actions
          const fieldsToRun = [...action.fields];
          if (
            lastCreatedSampleId &&
            (action.formKind === 'raw_settling' || action.formKind === 'raw_moisture')
          ) {
            fieldsToRun.unshift({
              fieldId: 'raw-smp',
              label: 'Registered Sample',
              value: lastCreatedSampleId,
            });
          } else if (lastCreatedSampleId && action.formKind === 'direct_result') {
            fieldsToRun.unshift({
              fieldId: 'dir-smp',
              label: 'Registered Sample',
              value: lastCreatedSampleId,
            });
          }

          for (const field of fieldsToRun) {
            if (signal.aborted) break;
            const label = `${field.label}: ${field.displayValue ?? field.value}`;
            await moveCursorTo(field.fieldId, label, signal);
            handlerRef.current.setField(field.fieldId, field.value);
            await sleep(230, signal);
          }

          if (autoSubmitMode === 'fill_only') {
            clearActiveHighlight();
            setExecutionLogs((prev) =>
              prev.map((l) =>
                l.id === action.id
                  ? { ...l, status: 'filled', detail: `Fields populated on screen for review — click Save to commit.` }
                  : l
              )
            );
            await sleep(250, signal);
            continue;
          }

          // Glide cursor to submit button and click
          await moveCursorTo(action.submitButtonId, `Saving: ${action.actionTitle}`, signal);
          await flashClickOnCursor(signal);
          const result = await handlerRef.current.submit();
          clearActiveHighlight();

          if (result.ok) {
            if (action.formKind === 'register_sample' && result.createdId != null) {
              lastCreatedSampleId = String(result.createdId);
            }
            setExecutionLogs((prev) =>
              prev.map((l) => (l.id === action.id ? { ...l, status: 'saved', detail: result.message } : l))
            );
          } else if (result.conflict) {
            setExecutionLogs((prev) =>
              prev.map((l) =>
                l.id === action.id
                  ? {
                      ...l,
                      status: 'duplicate',
                      detail: `Already recorded (${result.message}) — skipped double-entry.`,
                    }
                  : l
              )
            );
          } else {
            setExecutionLogs((prev) =>
              prev.map((l) => (l.id === action.id ? { ...l, status: 'error', detail: result.message } : l))
            );
          }

          await sleep(320, signal);
        }

        if (!signal.aborted) {
          setCursor(DEFAULT_CURSOR);
          setRunState('completed');
        }
      } catch (err: any) {
        clearActiveHighlight();
        setCursor(DEFAULT_CURSOR);
        if (signal.aborted || err?.message?.includes('stopped')) {
          setRunState('stopped');
        } else {
          setRunState('error');
        }
      }
    },
    [
      analyzeDraft,
      autoSubmitMode,
      clearActiveHighlight,
      flashClickOnCursor,
      moveCursorTo,
      navigate,
      waitForHandler,
    ]
  );

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      clearActiveHighlight();
    };
  }, [clearActiveHighlight]);

  return (
    <AutomationContext.Provider
      value={{
        isIntakeOpen,
        setIsIntakeOpen,
        draftLog,
        setDraftLog,
        analysis,
        runState,
        autoSubmitMode,
        setAutoSubmitMode,
        cursor,
        executionLogs,
        analyzeDraft,
        runLiveAutomation,
        stopAutomation,
        clearResults,
        registerHandler,
      }}
    >
      {children}
    </AutomationContext.Provider>
  );
}

export function useAutomation() {
  const ctx = useContext(AutomationContext);
  if (!ctx) {
    throw new Error('useAutomation must be used inside AutomationProvider');
  }
  return ctx;
}

export function useAutomationFormBridge(
  formKind: AutomationFormKind,
  handler: AutomationFormHandler
) {
  const { registerHandler } = useAutomation();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    return registerHandler(formKind, handlerRef);
  }, [formKind, registerHandler]);
}
