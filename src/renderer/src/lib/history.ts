import { useCallback, useEffect, useRef, useState } from 'react'

// Back and forward through the places visited, like a browser. A place is any plain
// object; one that differs from the current place (compared as JSON) is a new visit.

const LIMIT = 100

export function useNavHistory<T>(place: T, go: (place: T) => void) {
  const key = JSON.stringify(place)
  const [state, setState] = useState<{ stack: string[]; at: number }>({
    stack: [key],
    at: 0
  })
  const goRef = useRef(go)
  goRef.current = go

  useEffect(() => {
    setState((s) => {
      if (s.stack[s.at] === key) return s
      const stack = [...s.stack.slice(0, s.at + 1), key].slice(-LIMIT)
      return { stack, at: stack.length - 1 }
    })
  }, [key])

  const move = useCallback(
    (by: number) => {
      const at = state.at + by
      const target = state.stack[at]
      if (target === undefined) return
      setState((s) => ({ ...s, at }))
      goRef.current(JSON.parse(target) as T)
    },
    [state]
  )

  return {
    back: useCallback(() => move(-1), [move]),
    forward: useCallback(() => move(1), [move]),
    canBack: state.at > 0,
    canForward: state.at < state.stack.length - 1
  }
}
