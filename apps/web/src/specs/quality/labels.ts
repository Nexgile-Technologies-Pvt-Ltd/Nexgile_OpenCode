/** The words of the catalogue's topics and kinds of system (SCP-5), without the catalogue itself: the Checks tab names a topic too. */
import type { QualitySystem, QualityTopic } from '@nexgile/spec-model/quality-catalogue'

export const TOPIC_KEYS: Readonly<Record<QualityTopic, string>> = {
  answer_time: 'specs.quality.topic.answerTime',
  load: 'specs.quality.topic.load',
  growth: 'specs.quality.topic.growth',
  availability: 'specs.quality.topic.availability',
  recovery: 'specs.quality.topic.recovery',
  correctness: 'specs.quality.topic.correctness',
  ai_answers: 'specs.quality.topic.aiAnswers',
  security: 'specs.quality.topic.security',
  privacy: 'specs.quality.topic.privacy',
  keeping: 'specs.quality.topic.keeping',
  usability: 'specs.quality.topic.usability',
  accessibility: 'specs.quality.topic.accessibility',
  languages: 'specs.quality.topic.languages',
  devices: 'specs.quality.topic.devices',
  exchange: 'specs.quality.topic.exchange',
  safety: 'specs.quality.topic.safety',
  support: 'specs.quality.topic.support',
  operation: 'specs.quality.topic.operation',
  maintenance: 'specs.quality.topic.maintenance',
  cost: 'specs.quality.topic.cost',
}

export const SYSTEM_KEYS: Readonly<Record<QualitySystem, string>> = {
  web_shop: 'specs.quality.system.webShop',
  internal_tool: 'specs.quality.system.internalTool',
  api: 'specs.quality.system.api',
  batch: 'specs.quality.system.batch',
  mobile_app: 'specs.quality.system.mobileApp',
  data_platform: 'specs.quality.system.dataPlatform',
  machine_control: 'specs.quality.system.machineControl',
}
