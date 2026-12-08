import { Outlet } from 'react-router'
import { NavBar } from './NavBar'

export function Layout() {
  return (
    <div className="app">
      <main>
        <Outlet />
      </main>
      <NavBar />
    </div>
  )
}
