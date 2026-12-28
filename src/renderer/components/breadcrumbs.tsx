import { useNavigate } from 'react-router-dom'
import BreadcrumbComponent, { type BreadcrumbItemProps } from './breadcrumb'

export interface Crumb {
  label: string
  to?: string
}

/** Breadcrumb trails are useful for nested pages; a single current-page crumb only repeats the page title. */
export function Breadcrumbs({ items }: { items: Crumb[] }): JSX.Element | null {
  const navigate = useNavigate()
  if (items.length <= 1) return null

  const crumbs: BreadcrumbItemProps[] = items.map((item) => ({
    label: item.label,
    href: item.to,
    onSelect: (crumb) => {
      if (crumb.href) navigate(crumb.href)
    }
  }))

  return <BreadcrumbComponent className="mb-4" items={crumbs} />
}
