import { Outlet } from 'react-router'
import { NavBar } from './NavBar'
import { ToastHost } from './Toast'

export function Layout() {
  return (
    <div className="app">
      <main>
        <Outlet />
      </main>
      <ToastHost />
      <NavBar />
    </div>
  )
}
