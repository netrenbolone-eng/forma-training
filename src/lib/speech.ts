import { useCallback, useMemo, useRef, useState } from 'react'

type SpeechRecognitionAlternativeLike = { transcript: string }
type SpeechRecognitionResultLike = { 0: SpeechRecognitionAlternativeLike; isFinal: boolean }
type SpeechRecognitionEventLike = { results: ArrayLike<SpeechRecognitionResultLike> }
type SpeechRecognitionErrorLike = { error: string }
type RecognitionLike = {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorLike) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
}
type SpeechRecognitionConstructor = new () => RecognitionLike

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor
    webkitSpeechRecognition?: SpeechRecognitionConstructor
  }
}

export function useRussianSpeech(onText: (text: string) => void, onError: (error: string) => void) {
  const recognitionRef = useRef<RecognitionLike | null>(null)
  const [listening, setListening] = useState(false)
  const Constructor = useMemo(() => window.SpeechRecognition ?? window.webkitSpeechRecognition, [])
  const supported = Boolean(Constructor)

  const stop = useCallback(() => {
    recognitionRef.current?.stop()
    setListening(false)
  }, [])

  const start = useCallback(() => {
    if (!Constructor) {
      onError('unsupported')
      return
    }
    try {
      const recognition = new Constructor()
      recognition.lang = 'ru-RU'
      recognition.interimResults = false
      recognition.maxAlternatives = 1
      recognition.onresult = (event) => {
        const result = event.results[event.results.length - 1]
        if (result?.isFinal) onText(result[0].transcript)
      }
      recognition.onerror = (event) => onError(event.error)
      recognition.onend = () => setListening(false)
      recognitionRef.current = recognition
      recognition.start()
      setListening(true)
    } catch {
      setListening(false)
      onError('unavailable')
    }
  }, [Constructor, onError, onText])

  return { supported, listening, start, stop }
}
