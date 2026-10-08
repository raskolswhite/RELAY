import { useNavigate } from 'react-router-dom'
import BreadcrumbComponent, { type BreadcrumbItemProps } from './breadcrumb'

export interface Crumb {
  label: string
  to?: string
}

/** Breadcrumb on every screen below the top level (spec §10.4, breadcrumb-7). */
export function Breadcrumbs({ items }: { items: Crumb[] }): JSX.Element | null {
  const navigate = useNavigate()
  if (items.length === 0) return null

  const crumbs: BreadcrumbItemProps[] = items.map((item) => ({
    label: item.label,
    href: item.to,
    onSelect: (crumb) => {
      if (crumb.href) navigate(crumb.href)
    }
  }))

  return <BreadcrumbComponent className="mb-4" items={crumbs} />
}