import { Fragment } from 'react'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator
} from './ui/breadcrumb'

/**
 * Breadcrumb trail (registry breadcrumb-7, adapted per spec §10.2): one row of
 * links separated by separators, last item is the current page.
 */

export interface BreadcrumbItemProps {
  label: string
  href?: string
  onSelect?: (crumb: BreadcrumbItemProps) => void
}

interface BreadcrumbProps {
  items: BreadcrumbItemProps[]
  className?: string
}

function BreadcrumbComponent({ items, className }: BreadcrumbProps): React.ReactElement {
  return (
    <Breadcrumb className={className}>
      <BreadcrumbList>
        {items.map((item, i) => (
          <Fragment key={`${item.label}-${i}`}>
            <BreadcrumbItem>
              {item.href && i < items.length - 1 ? (
                <BreadcrumbLink asChild>
                  <a
                    href={item.href}
                    onClick={(e) => {
                      e.preventDefault()
                      item.onSelect?.(item)
                    }}
                  >
                    {item.label}
                  </a>
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage>{item.label}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
            {i < items.length - 1 && <BreadcrumbSeparator />}
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
}

export default BreadcrumbComponent
export { BreadcrumbComponent }