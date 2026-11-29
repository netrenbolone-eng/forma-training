import { useEffect, useState } from 'react'
import { App } from '../App'
import { OwnerAdmin } from './OwnerAdmin'

export function AccessGate() {
  const [isOwner, setIsOwner] = useState(false)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const type = params.get('type')
    if (type === 'owner') setIsOwner(true)
    // Убираем проверку доступа — открываем сразу
  }, [])

  if (isOwner) return <OwnerAdmin />
  return <App />
}