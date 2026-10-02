import * as React from "react"
import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Loader2 } from "lucide-react"

const buttonVariantsBase = cva(
  "group/button btn-spring inline-flex shrink-0 items-center justify-center rounded-xl border border-transparent bg-clip-padding text-sm font-semibold whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-busy:opacity-100! aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        outline:
          "border-input bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "bg-destructive/10 text-destructive hover:bg-destructive/15 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-11 gap-2 px-5 has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
        xs: "h-7 gap-1 rounded-lg px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-9 gap-1.5 rounded-lg px-3.5 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        lg: "h-12 gap-2 px-6 text-base has-data-[icon=inline-end]:pr-5 has-data-[icon=inline-start]:pl-5",
        icon: "size-10",
        "icon-xs": "size-7 rounded-lg [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8 rounded-lg",
        "icon-lg": "size-12",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

// Button classes for elements that aren't a Button (links styled as buttons). Conflicting classes are
// resolved here too, so e.g. the outline border isn't lost to the base `border-transparent`.
function buttonVariants(props?: Parameters<typeof buttonVariantsBase>[0]) {
  return cn(buttonVariantsBase(props))
}

type ButtonProps = ButtonPrimitive.Props & VariantProps<typeof buttonVariantsBase> & {
  loading?: boolean // shows the spinner and blocks clicks (for submit buttons driven by a form)
}

// Press feedback for actions that take a moment: when onClick returns a promise, the button ignores
// further clicks until it settles, and shows a spinner (in place of its label, so the width holds)
// if it takes longer than a blink. Nothing to wire up per button.
const SPINNER_DELAY_MS = 150

// forwardRef: base-ui triggers (Dialog, Popover) render a Button through their `render` prop and need
// its DOM node to anchor popups and return focus.
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button({ className, variant = "default", size = "default", loading = false, onClick, children, ...props }, ref) {
    const [pending, setPending] = React.useState(false)
    const [spinner, setSpinner] = React.useState(false)
    const busy = React.useRef(false)
    const mounted = React.useRef(true)
    React.useEffect(() => {
      mounted.current = true
      return () => { mounted.current = false }
    }, [])

    const handleClick: ButtonPrimitive.Props["onClick"] = (event) => {
      if (busy.current) {
        event.preventDefault()
        return
      }
      const result = onClick?.(event) as unknown
      if (result && typeof (result as Promise<unknown>).then === "function") {
        busy.current = true
        setPending(true)
        const timer = setTimeout(() => mounted.current && setSpinner(true), SPINNER_DELAY_MS)
        ;(result as Promise<unknown>).finally(() => {
          clearTimeout(timer)
          busy.current = false
          if (mounted.current) {
            setPending(false)
            setSpinner(false)
          }
        })
      }
    }

    const showSpinner = loading || spinner
    return (
      <ButtonPrimitive
        ref={ref}
        data-slot="button"
        aria-busy={loading || pending || undefined}
        className={buttonVariants({ variant, size, className: cn("relative", (loading || pending) && "pointer-events-none", className) })}
        onClick={handleClick}
        {...props}
      >
        {showSpinner ? (
          <>
            <span className="invisible contents">{children}</span>
            <Loader2 aria-hidden className="absolute inset-0 m-auto animate-spin" />
          </>
        ) : children}
      </ButtonPrimitive>
    )
  }
)

export { Button, buttonVariants }
