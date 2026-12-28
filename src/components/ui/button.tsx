import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const buttonClass = cva(
  "btn inline-flex items-center justify-center gap-2 rounded-md px-4 text-[15px] font-semibold min-h-12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-40",
  {
    variants: {
      variant: {
        primary: "bg-ink text-paper hover:bg-ink-soft",
        secondary: "border border-[#b8b8b8] bg-card text-ink hover:bg-paper-2",
        ghost: "bg-transparent text-ink-soft hover:bg-paper-2 hover:text-ink",
        danger: "bg-transparent text-danger hover:bg-paper-2",
      },
      full: {
        true: "w-full",
        false: "",
      },
    },
    defaultVariants: { variant: "primary", full: false },
  },
);

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonClass>;

export function Button({ className, variant, full, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonClass({ variant, full }), className)} {...props} />;
}
