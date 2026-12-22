export interface Order {
  id: string;
  customerName: string;
  productId: string;
  quantity: number;
  totalAmount: number;
  status: number | string;
  processingAttempts?: number;
  lastProcessingError?: string;
  createdAt: string;
  updatedAt?: string;
}

export enum OrderStatus {
  Pending = 1,
  Processed = 2,
  Failed = 3
}

export interface Inventory {
  id: string;
  productId: string;
  productName: string;
  availableQuantity: number;
}

export interface NotificationLog {
  id: string;
  orderId: string;
  customerName: string;
  message: string;
  sentAt: string;
}

export interface ProcessedEventRecord {
  consumerName: string;
  eventId: string;
  orderId: string;
  processedAt: string;
}

export interface SimulationStateInfo {
  id: number;
  failTransientDbOnFirstAttempt: boolean;
  simulatePostCommitCrash: boolean;
  lastFaultTriggered?: string | null;
  updatedAt: string;
}

export interface DemoStatus {
  productId: string;
  currentBalance: number;
  processedEventsCount: number;
  simulationState?: SimulationStateInfo | null;
  recentOrders: Order[];
  recentProcessedEvents: ProcessedEventRecord[];
}

export interface CreateOrderRequest {
  customerName: string;
  productId: string;
  quantity: number;
  totalAmount: number;
}

export interface CreateOrderResponse {
  orderId: string;
  eventId?: string;
  customerName: string;
  productId: string;
  quantity: number;
  totalAmount: number;
  status: number | string;
  createdAt: string;
}

export interface ToastMessage {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  timestamp: Date;
}

export interface PubSubLogEntry {
  id: string;
  orderId?: string;
  stage: 'producer' | 'exchange' | 'inventory_queue' | 'notification_queue' | 'inventory_worker' | 'notification_worker';
  routingKey?: string;
  description: string;
  data: any;
  timestamp: Date;
}

export interface TrackedOrderSummary {
  orderId: string;
  customerName?: string;
  productInfo?: string;
  routingKey?: string;
  stageLabel: string;
  updatedAt: Date;
}

export interface DidacticStepInfo {
  orderId: string;
  stepNumber: number;
  totalSteps: number;
  title: string;
  stageName: string;
  description: string;
  nodeId: string;
  subStage?: 'producer_transit' | 'exchange_routing' | 'inventory_buffering' | 'inventory_consuming' | 'notification_buffering' | 'notification_consuming';
  remainingSeconds: number;
  totalSeconds: number;
  routingKey?: string;
  customerName?: string;
  productId?: string;
  quantity?: number;
  productInfo?: string;
  amount?: number;
  success?: boolean;
  remainingStock?: number;
  message?: string;
  rawPayload?: any;
}

const currencyFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL'
});

/**
 * Formats a GUIDv7 consistently while keeping the unique random suffix visible.
 */
export function formatOrderId(id?: string | null): string {
  if (!id) return '--------';
  const clean = id.trim();
  if (clean.length <= 14) return clean;
  return `${clean.slice(0, 4)}…${clean.slice(-8)}`;
}

export function formatCurrencyBRL(value: number): string {
  return currencyFormatter.format(value ?? 0);
}

/**
 * Normalizes ISO timestamps returned from SQL Server without an explicit offset as UTC.
 */
export function parseUtcDate(value?: string | null): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  const hasOffset = /([zZ]|[+-]\d{2}:\d{2})$/.test(trimmed);
  const parsed = new Date(hasOffset ? trimmed : `${trimmed}Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
