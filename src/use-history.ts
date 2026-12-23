import { useCallback, useReducer } from 'react';
import type { Project } from './engine/types';

interface State {
  current: Project;
  past: Project[];
  future: Project[];
  merge: string | null;
}
type Action =
  | { type: 'set'; update: Project | ((project: Project) => Project); merge?: string }
  | { type: 'reset'; project: Project }
  | { type: 'undo' | 'redo' | 'end-merge' };
function reducer(state: State, action: Action): State {
  if (action.type === 'end-merge') return { ...state, merge: null };
  if (action.type === 'reset')
    return { current: action.project, past: [], future: [], merge: null };
  if (action.type === 'undo')
    return state.past.length
      ? {
          current: state.past.at(-1)!,
          past: state.past.slice(0, -1),
          future: [state.current, ...state.future],
          merge: null,
        }
      : state;
  if (action.type === 'redo')
    return state.future.length
      ? {
          current: state.future[0],
          past: [...state.past, state.current],
          future: state.future.slice(1),
          merge: null,
        }
      : state;
  if (action.type !== 'set') return state;
  const current =
    typeof action.update === 'function' ? action.update(state.current) : action.update;
  if (current === state.current) return state;
  return {
    current,
    past:
      action.merge && action.merge === state.merge
        ? state.past
        : [...state.past.slice(-49), state.current],
    future: [],
    merge: action.merge ?? null,
  };
}
export function useHistory(project: Project) {
  const [state, dispatch] = useReducer(reducer, {
    current: project,
    past: [],
    future: [],
    merge: null,
  });
  const set = useCallback(
    (update: Project | ((project: Project) => Project), merge?: string) =>
      dispatch({ type: 'set', update, merge }),
    [],
  );
  const reset = useCallback((project: Project) => dispatch({ type: 'reset', project }), []);
  const undo = useCallback(() => dispatch({ type: 'undo' }), []);
  const redo = useCallback(() => dispatch({ type: 'redo' }), []);
  const endMerge = useCallback(() => dispatch({ type: 'end-merge' }), []);
  return {
    project: state.current,
    set,
    reset,
    undo,
    redo,
    endMerge,
    canUndo: !!state.past.length,
    canRedo: !!state.future.length,
  };
}
