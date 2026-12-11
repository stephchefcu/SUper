"use client"

import { useSyncExternalStore } from "react"
import { Toaster as Sonner } from "sonner"

type ToasterProps = React.ComponentProps<typeof Sonner>

// Phones (below md, where the bottom tab bar and Save bars are): toasts show at the top, below the
// notch, so they never cover the tab bar or a Save button. Laptops and tablets: bottom right.
const PHONE = "(max-width: 767px)"
const subscribe = (onChange: () => void) => {
  const mq = window.matchMedia(PHONE)
  mq.addEventListener("change", onChange)
  return () => mq.removeEventListener("change", onChange)
}
const usePhone = () => useSyncExternalStore(subscribe, () => window.matchMedia(PHONE).matches, () => false)

// The app is light-only; toasts use the app's own surface, border and text colors.
const Toaster = ({ ...props }: ToasterProps) => {
  const phone = usePhone()
  return (
    <Sonner
      theme="light"
      position={phone ? "top-center" : "bottom-right"}
      mobileOffset={{ top: "calc(env(safe-area-inset-top) + 0.75rem)", left: "1rem", right: "1rem" }}
      className="toaster"
      toastOptions={{
        classNames: {
          toast: "!rounded-xl !border-border !bg-popover !text-popover-foreground !shadow-lg !font-sans",
          title: "!font-semibold",
          description: "!text-muted-foreground",
          success: "[&_[data-icon]]:!text-success",
          error: "[&_[data-icon]]:!text-destructive",
          warning: "[&_[data-icon]]:!text-warning",
          info: "[&_[data-icon]]:!text-primary",
          actionButton: "!bg-primary !text-primary-foreground !rounded-lg",
          cancelButton: "!bg-muted !text-muted-foreground !rounded-lg",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
