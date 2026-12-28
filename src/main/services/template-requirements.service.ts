import type { TemplateRequirement, TemplateRequirementStatus } from '../../shared/types/domain'

export interface TemplateRequirementEnvironment {
  battery: boolean
  wifi: boolean
  administrator: boolean
}

const REQUIREMENT_LABELS: Record<TemplateRequirement, string> = {
  battery: 'A supported battery was not detected.',
  wifi: 'Windows could not read Wi-Fi connection state.',
  administrator: 'The fixed administrator helper is not available.'
}

export function evaluateTemplateRequirements(requirements: TemplateRequirement[], environment: TemplateRequirementEnvironment): TemplateRequirementStatus {
  const reasons: TemplateRequirementStatus['reasons'] = {}
  for (const requirement of requirements) if (!environment[requirement]) reasons[requirement] = REQUIREMENT_LABELS[requirement]
  return { available: Object.keys(reasons).length === 0, reasons }
}
