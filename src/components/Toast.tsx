import { hideToast, useToast } from '../lib/toast'

/** Le message du moment (lib/toast.ts), posé au-dessus de la barre de navigation. */
export function ToastHost() {
  const toast = useToast()
  return (
    <div className="toast-host" role="status" aria-live="polite">
      {toast && (
        <div key={toast.id} className="toast">
          <span>{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                toast.action?.run()
                hideToast()
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
