// Copyright 2026 BlackSmithSoft B.V.
// SPDX-License-Identifier: Apache-2.0

/**
 * The keyboard's Next / Done key — which one a field shows, and where Next goes.
 *
 * Every editable text input in the form registers here. The chain keeps them in **document
 * order** and answers two questions for each: "is there an input after me?" — which decides
 * whether the return key reads Next or Done — and "focus the one after me".
 *
 * Three things make this more than a list of refs:
 *
 * - **Order is not mount order.** A conditional that reveals a field mid-form mounts it last,
 *   and a grid row added later mounts after everything below the grid. So the order comes from
 *   walking the form against its data, the same walk `scrollToFirstError` uses.
 * - **Only what is on screen takes part.** A hidden field, a read-only field, a closed phone
 *   card and a wizard page that is not showing all have no mounted input, so they are simply
 *   absent — the last input of a wizard page says Done, not Next into a page nobody can see.
 * - **The answer is known before focus.** Changing the return key of an input that already has
 *   the keyboard up is unreliable on both platforms, so each input subscribes and re-renders
 *   when — and only when — its own answer flips.
 *
 * Controls that are not text inputs (selects, checkboxes, pickers) are skipped: Next moves to
 * the next field the keyboard can actually type into.
 */

import { createContext, useCallback, useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import type { ReturnKeyTypeOptions, TextInput, TextInputProps } from 'react-native';

interface ChainEntry {
  path: string;
  /** Orders several inputs that share one path — the three boxes of a `day`, say. */
  slot: number;
  /** Registration sequence: the tiebreak, and the order for paths the form walk does not know. */
  seq: number;
  focus: () => boolean;
}

export interface KeyboardChain {
  register: (id: object, path: string, slot: number, focus: () => boolean) => () => void;
  subscribe: (onStoreChange: () => void) => () => void;
  hasNext: (id: object) => boolean;
  /** Move focus to the next input. `false` when there is none, or none would take focus. */
  focusNext: (id: object) => boolean;
}

/**
 * @param documentOrder every data path of the form, in the order it is drawn.
 * @param reveal called with the path about to receive focus, so the host can scroll to it.
 */
export function createKeyboardChain(
  documentOrder: () => readonly string[],
  reveal?: (path: string) => void
): KeyboardChain {
  const entries = new Map<object, ChainEntry>();
  const listeners = new Set<() => void>();
  let seq = 0;
  let sorted: object[] | null = null;
  let position = new Map<object, number>();

  const invalidate = (): void => {
    sorted = null;
    listeners.forEach((listener) => listener());
  };

  /**
   * Rebuilt only when the set of inputs changes. A value edit cannot reorder inputs that are
   * already mounted — anything that moves a field also remounts or re-registers it.
   */
  const order = (): object[] => {
    if (sorted) return sorted;
    const rank = new Map<string, number>();
    documentOrder().forEach((path, index) => {
      if (!rank.has(path)) rank.set(path, index);
    });
    const rankOf = (entry: ChainEntry): number => rank.get(entry.path) ?? Number.MAX_SAFE_INTEGER;
    const next = [...entries.keys()].sort((a, b) => {
      const left = entries.get(a) as ChainEntry;
      const right = entries.get(b) as ChainEntry;
      return rankOf(left) - rankOf(right) || left.slot - right.slot || left.seq - right.seq;
    });
    position = new Map(next.map((id, index) => [id, index]));
    sorted = next;
    return next;
  };

  return {
    register: (id, path, slot, focus) => {
      entries.set(id, { path, slot, seq: (seq += 1), focus });
      invalidate();
      return () => {
        if (entries.delete(id)) invalidate();
      };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hasNext: (id) => {
      const list = order();
      const index = position.get(id);
      return index !== undefined && index < list.length - 1;
    },
    focusNext: (id) => {
      const list = order();
      const index = position.get(id);
      if (index === undefined) return false;
      // An input whose native view has gone without unregistering yet is stepped over rather
      // than ending the chain: the key said Next, so something should take the focus.
      for (let cursor = index + 1; cursor < list.length; cursor += 1) {
        const entry = entries.get(list[cursor] as object);
        if (!entry || !entry.focus()) continue;
        reveal?.(entry.path);
        return true;
      }
      return false;
    },
  };
}

export const FormioKeyboardContext = createContext<KeyboardChain | null>(null);

export interface FormioKeyboardFieldOptions {
  /** Position among several inputs drawn for the same path. Lower comes first. Default `0`. */
  slot?: number;
  /** A disabled or read-only input takes no part: nothing can type into it. */
  disabled?: boolean;
  /**
   * A multiline input keeps its return key for new lines. It can still *receive* focus from the
   * field before it; it just does not pass it on.
   */
  multiline?: boolean;
  /**
   * Runs when the return key is pressed, before focus moves. Return `true` to keep the focus
   * where it is — a tags box that has just turned the typed text into a tag.
   */
  onSubmit?: () => boolean | void;
}

/** Spread onto a `TextInput`. */
export interface FormioKeyboardFieldProps {
  ref: { current: TextInput | null };
  returnKeyType?: ReturnKeyTypeOptions;
  submitBehavior?: TextInputProps['submitBehavior'];
  onSubmitEditing?: () => void;
}

const NO_SUBSCRIBE = () => () => undefined;

/**
 * Join the form's keyboard chain. Returns the props to spread onto the `TextInput`:
 *
 * ```tsx
 * const keyboard = useFormioKeyboardField(path);
 * return <TextInput {...keyboard} value={...} />;
 * ```
 *
 * The return key reads **Next** while another editable text input follows this one, and **Done**
 * on the last. Next moves the focus without dropping the keyboard; Done dismisses it. Host
 * controls supplied through `overrides` can call this too, and then take their place in the
 * same chain as the built-in ones. Outside a `FormioRenderer` every input is simply Done.
 */
export function useFormioKeyboardField(
  path: string,
  options: FormioKeyboardFieldOptions = {}
): FormioKeyboardFieldProps {
  const { slot = 0, disabled = false, multiline = false } = options;
  const chain = useContext(FormioKeyboardContext);
  const ref = useRef<TextInput | null>(null);
  const id = useRef({}).current;
  const onSubmit = useRef(options.onSubmit);
  onSubmit.current = options.onSubmit;

  useEffect(() => {
    if (!chain || disabled) return undefined;
    return chain.register(id, path, slot, () => {
      const input = ref.current;
      if (!input || typeof input.focus !== 'function') return false;
      input.focus();
      return true;
    });
  }, [chain, disabled, id, path, slot]);

  const getSnapshot = useCallback(() => (chain ? chain.hasNext(id) : false), [chain, id]);
  const hasNext = useSyncExternalStore(chain?.subscribe ?? NO_SUBSCRIBE, getSnapshot, getSnapshot);

  const onSubmitEditing = useCallback(() => {
    if (onSubmit.current?.() === true) return;
    if (chain?.focusNext(id)) return;
    // Nothing took the focus: the keyboard has no reason to stay up.
    ref.current?.blur?.();
  }, [chain, id]);

  if (multiline || disabled) return { ref };

  return {
    ref,
    returnKeyType: hasNext ? 'next' : 'done',
    // `submit` keeps the keyboard up while the focus changes hands; blurring first makes it drop
    // and rise again between every pair of fields.
    submitBehavior: hasNext ? 'submit' : 'blurAndSubmit',
    onSubmitEditing,
  };
}
