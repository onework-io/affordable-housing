import { useEffect } from 'react'
import { FrontShell } from '@/front/FrontShell'
import { useAppStore } from '@/store/useAppStore'

import { AdminApp } from '@/admin/AdminApp'
import { useRoute } from '@/router'
import { useAuth } from '@/admin/auth'
import { Login } from '@/admin/Login'

export function App() {
  const path = useRoute()
  const user = useAuth((s) => s.user)
  // 整個圖台（前台與後台）都需先登入；登入後回到原本要去的頁面
  if (!user) return <Login />
  return path.startsWith('/admin') ? <AdminApp path={path} /> : <FrontApp />
}

function FrontApp() {
  // 每次進入前台都重新載入，套用後台最新設定；#/?focus=<社區代碼> 會直接選取該社區
  useEffect(() => {
    const focus = new URLSearchParams(location.hash.split('?')[1] ?? '').get('focus')
    useAppStore.setState({ ready: false })
    useAppStore
      .getState()
      .init()
      .then(() => {
        if (focus) useAppStore.getState().selectCommunity(focus)
      })
  }, [])

  return <FrontShell />
}

