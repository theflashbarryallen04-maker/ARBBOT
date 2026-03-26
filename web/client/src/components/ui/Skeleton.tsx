import { type HTMLAttributes } from 'react'
import { cn } from '../../lib/utils'

interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {
  /** Width class, e.g. "w-24" */
  width?: string
  /** Height class, e.g. "h-4" */
  height?: string
}

function Skeleton({ className, width, height, ...props }: SkeletonProps) {
  return (
    <div
      className={cn(
        'animate-shimmer rounded-md bg-gradient-to-r from-dark-700 via-dark-600 to-dark-700 bg-[length:200%_100%]',
        width ?? 'w-full',
        height ?? 'h-4',
        className
      )}
      {...props}
    />
  )
}

export { Skeleton }
export type { SkeletonProps }
