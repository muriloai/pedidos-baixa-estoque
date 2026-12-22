import { Injectable, inject, signal } from '@angular/core';
import * as signalR from '@microsoft/signalr';
import { ToastService } from './toast.service';
import {
  PubSubLogEntry,
  DidacticStepInfo,
  TrackedOrderSummary,
  DemoStatus,
  Order,
  OrderStatus,
  formatOrderId
} from '../models';

export interface MessageCounters {
  published: number;
  inventoryProcessed: number;
  notificationProcessed: number;
}

interface EnqueuedStep {
  type: 'publish' | 'inventory' | 'notification';
  orderId: string;
  data: any;
  receivedAt: Date;
}

@Injectable({
  providedIn: 'root'
})
export class SignalRService {
  private readonly toast = inject(ToastService);
  private hubConnection?: signalR.HubConnection;

  readonly connectionStatus = signal<'connected' | 'connecting' | 'disconnected'>('disconnected');
  readonly counters = signal<MessageCounters>({
    published: 0,
    inventoryProcessed: 0,
    notificationProcessed: 0
  });

  readonly activeNode = signal<string | null>(null);
  readonly logs = signal<PubSubLogEntry[]>([]);
  readonly selectedOrderId = signal<string | null>(null);
  readonly lastTrackedOrder = signal<TrackedOrderSummary | null>(null);
  readonly demoStatus = signal<DemoStatus | null>(null);

  readonly orderEventTrigger = signal<number>(0);
  readonly inventoryEventTrigger = signal<number>(0);
  readonly notificationEventTrigger = signal<number>(0);
  readonly demoStatusTrigger = signal<number>(0);

  readonly delaySeconds = signal<number>(2);
  readonly isPlaying = signal<boolean>(false);
  readonly currentStep = signal<DidacticStepInfo | null>(null);
  readonly pendingStepsCount = signal<number>(0);
  readonly pendingOrderIds = signal<Set<string>>(new Set());

  private seenProcessedEventIds = new Set<string>();
  private seenSignalRInventoryOrders = new Set<string>();
  private stepQueue: EnqueuedStep[] = [];
  private isProcessingQueue = false;
  private abortCurrentTimer = false;

  isOrderPending(orderId: string): boolean {
    return this.pendingOrderIds().has(orderId);
  }

  selectOrder(orderId: string | null): void {
    this.selectedOrderId.set(orderId);
  }

  setDemoStatus(status: DemoStatus): void {
    this.demoStatus.set(status);
    if (status.recentProcessedEvents?.length) {
      let newObserved = 0;
      for (const ev of status.recentProcessedEvents) {
        const key = `${ev.consumerName}:${ev.eventId}`;
        if (!this.seenProcessedEventIds.has(key)) {
          this.seenProcessedEventIds.add(key);
          if (!this.seenSignalRInventoryOrders.has(ev.orderId)) {
            newObserved++;
          }
        }
      }
      if (newObserved > 0) {
        this.counters.update(c => ({ ...c, inventoryProcessed: c.inventoryProcessed + newObserved }));
      }
    }
  }

  reconcileOrders(orders: Order[]): void {
    const activeStepOrderId = this.currentStep()?.orderId;
    const pendingSet = this.pendingOrderIds();
    let changed = false;
    const next = new Set(pendingSet);

    for (const order of orders) {
      if (order.id === activeStepOrderId) continue;
      const statusText = String(order.status).toLowerCase();
      const isSettled =
        order.status === OrderStatus.Processed ||
        order.status === OrderStatus.Failed ||
        statusText === 'processed' ||
        statusText === 'failed';
      if (isSettled && next.has(order.id)) {
        next.delete(order.id);
        changed = true;
      }
    }

    if (changed) {
      this.pendingOrderIds.set(next);
    }
  }

  setDelay(seconds: number): void {
    this.delaySeconds.set(seconds);
    if (seconds === 0) {
      this.skipCurrentStep();
    }
  }

  skipCurrentStep(): void {
    this.abortCurrentTimer = true;
  }

  startConnection(): void {
    if (this.hubConnection && this.hubConnection.state === signalR.HubConnectionState.Connected) {
      return;
    }

    this.connectionStatus.set('connecting');

    const baseUrl = (typeof window !== 'undefined' && window.location.port !== '4200' && window.location.port !== '')
      ? window.location.origin
      : 'http://localhost:5000';

    this.hubConnection = new signalR.HubConnectionBuilder()
      .withUrl(`${baseUrl}/hubs/order-events`, {
        skipNegotiation: false,
        transport: signalR.HttpTransportType.WebSockets | signalR.HttpTransportType.LongPolling
      })
      .withAutomaticReconnect([0, 2000, 5000, 10000])
      .configureLogging(signalR.LogLevel.Information)
      .build();

    this.registerHandlers();

    this.hubConnection
      .start()
      .then(() => {
        this.connectionStatus.set('connected');
      })
      .catch((err) => {
        this.connectionStatus.set('disconnected');
        console.warn('[SignalR] Falha ao conectar ao hub:', err);
      });

    this.hubConnection.onreconnecting(() => this.connectionStatus.set('connecting'));
    this.hubConnection.onreconnected(() => {
      this.connectionStatus.set('connected');
      this.toast.info('Conexão restaurada', 'Canal em tempo real reconectado.');
    });
    this.hubConnection.onclose(() => this.connectionStatus.set('disconnected'));
  }

  private registerHandlers(): void {
    if (!this.hubConnection) return;

    this.hubConnection.on('OrderPublished', (data: any) => {
      this.enqueueStep({
        type: 'publish',
        orderId: String(data.orderId),
        data,
        receivedAt: new Date()
      });
    });

    this.hubConnection.on('InventoryProcessed', (data: any) => {
      this.enqueueStep({
        type: 'inventory',
        orderId: String(data.orderId),
        data,
        receivedAt: new Date()
      });
    });

    this.hubConnection.on('NotificationDispatched', (data: any) => {
      this.enqueueStep({
        type: 'notification',
        orderId: String(data.orderId),
        data,
        receivedAt: new Date()
      });
    });
  }

  private enqueueStep(step: EnqueuedStep): void {
    this.stepQueue.push(step);
    this.pendingStepsCount.set(this.stepQueue.length);
    this.processStepQueue();
  }

  private async processStepQueue(): Promise<void> {
    if (this.isProcessingQueue) return;
    this.isProcessingQueue = true;
    this.isPlaying.set(true);

    try {
      while (this.stepQueue.length > 0) {
        const step = this.stepQueue.shift()!;
        this.pendingStepsCount.set(this.stepQueue.length);
        await this.executeStep(step);
      }
    } finally {
      this.isProcessingQueue = false;
      this.isPlaying.set(false);
      this.currentStep.set(null);
      this.activeNode.set(null);
    }
  }

  private async executeStep(step: EnqueuedStep): Promise<void> {
    const shortId = formatOrderId(step.orderId);

    if (step.type === 'publish') {
      this.pendingOrderIds.update(set => {
        const next = new Set(set);
        next.add(step.orderId);
        return next;
      });

      this.counters.update(c => ({ ...c, published: c.published + 1 }));
      this.selectedOrderId.set(step.orderId);
      this.lastTrackedOrder.set({
        orderId: step.orderId,
        customerName: step.data.customerName,
        productInfo: `${step.data.quantity}x ${step.data.productId}`,
        routingKey: step.data.routingKey || 'order.created',
        stageLabel: 'Publicado na fila',
        updatedAt: new Date()
      });

      this.addLog({
        id: Math.random().toString(36).substring(2, 9),
        orderId: step.orderId,
        stage: 'exchange',
        routingKey: step.data.routingKey || 'order.created',
        description: `Pedido ${shortId} publicado em order-events (${step.data.quantity}x ${step.data.productId}).`,
        data: step.data,
        timestamp: new Date()
      });

      this.orderEventTrigger.update(v => v + 1);
      this.demoStatusTrigger.update(v => v + 1);

      await this.runStepTimer({
        orderId: step.orderId,
        stepNumber: 1,
        totalSteps: 3,
        title: 'Publicação na exchange',
        stageName: 'POST /orders → order-events',
        description: `Pedido ${shortId} gravado como pendente e encaminhado às filas vinculadas.`,
        nodeId1: 'producer',
        nodeId2: 'exchange',
        subStage1: 'producer_transit',
        subStage2: 'exchange_routing',
        routingKey: step.data.routingKey || 'order.created',
        customerName: step.data.customerName,
        productId: step.data.productId,
        quantity: step.data.quantity,
        amount: step.data.totalAmount,
        productInfo: `${step.data.quantity}x ${step.data.productId}`,
        rawPayload: step.data
      });
    } else if (step.type === 'inventory') {
      this.pendingOrderIds.update(set => {
        const next = new Set(set);
        next.delete(step.orderId);
        return next;
      });

      this.seenSignalRInventoryOrders.add(step.orderId);
      this.counters.update(c => ({ ...c, inventoryProcessed: c.inventoryProcessed + 1 }));
      const isSuccess = step.data.success === true;

      this.lastTrackedOrder.set({
        orderId: step.orderId,
        productInfo: `${step.data.productId} · saldo ${step.data.remainingStock} un`,
        routingKey: 'order.created',
        stageLabel: isSuccess ? 'Baixa concluída' : 'Rejeitado por saldo',
        updatedAt: new Date()
      });

      this.addLog({
        id: Math.random().toString(36).substring(2, 9),
        orderId: step.orderId,
        stage: 'inventory_worker',
        routingKey: 'order.created',
        description: `Pedido ${shortId}: ${step.data.message || 'Baixa processada'}`,
        data: step.data,
        timestamp: new Date()
      });

      if (isSuccess) {
        this.toast.success(
          `Estoque atualizado (${step.data.productId})`,
          `Pedido ${shortId} processado. Saldo atual: ${step.data.remainingStock} un.`
        );
      } else {
        this.toast.warning(
          `Saldo insuficiente (${step.data.productId})`,
          `Pedido ${shortId} marcado com falha.`
        );
      }

      this.inventoryEventTrigger.update(v => v + 1);
      this.orderEventTrigger.update(v => v + 1);
      this.demoStatusTrigger.update(v => v + 1);

      await this.runStepTimer({
        orderId: step.orderId,
        stepNumber: 2,
        totalSteps: 3,
        title: 'Baixa no estoque',
        stageName: 'inventory-queue → InventoryWorker',
        description: isSuccess
          ? `InventoryWorker descontou ${step.data.quantity}x ${step.data.productId} e confirmou o pedido ${shortId}.`
          : `Saldo insuficiente para ${step.data.productId}. Pedido ${shortId} marcado com falha.`,
        nodeId1: 'inventory_queue',
        nodeId2: 'inventory_worker',
        subStage1: 'inventory_buffering',
        subStage2: 'inventory_consuming',
        routingKey: 'order.created',
        productId: step.data.productId,
        quantity: step.data.quantity,
        remainingStock: step.data.remainingStock,
        success: isSuccess,
        message: step.data.message,
        productInfo: `${step.data.productId} (saldo ${step.data.remainingStock})`,
        rawPayload: step.data
      });
    } else if (step.type === 'notification') {
      this.counters.update(c => ({ ...c, notificationProcessed: c.notificationProcessed + 1 }));

      this.lastTrackedOrder.set({
        orderId: step.orderId,
        customerName: step.data.customerName,
        routingKey: 'order.#',
        stageLabel: 'Notificação registrada',
        updatedAt: new Date()
      });

      this.addLog({
        id: Math.random().toString(36).substring(2, 9),
        orderId: step.orderId,
        stage: 'notification_worker',
        routingKey: 'order.#',
        description: `Pedido ${shortId}: notificação gravada para ${step.data.customerName}.`,
        data: step.data,
        timestamp: new Date()
      });

      this.notificationEventTrigger.update(v => v + 1);
      this.orderEventTrigger.update(v => v + 1);
      this.inventoryEventTrigger.update(v => v + 1);
      this.demoStatusTrigger.update(v => v + 1);

      await this.runStepTimer({
        orderId: step.orderId,
        stepNumber: 3,
        totalSteps: 3,
        title: 'Registro de notificação',
        stageName: 'notification-queue → NotificationWorker',
        description: `NotificationWorker gravou o aviso do pedido ${shortId} para ${step.data.customerName}.`,
        nodeId1: 'notification_queue',
        nodeId2: 'notification_worker',
        subStage1: 'notification_buffering',
        subStage2: 'notification_consuming',
        routingKey: 'order.#',
        customerName: step.data.customerName,
        message: step.data.message,
        rawPayload: step.data
      });
    }
  }

  private async runStepTimer(info: {
    orderId: string;
    stepNumber: number;
    totalSteps: number;
    title: string;
    stageName: string;
    description: string;
    nodeId1: string;
    nodeId2: string;
    subStage1: 'producer_transit' | 'exchange_routing' | 'inventory_buffering' | 'inventory_consuming' | 'notification_buffering' | 'notification_consuming';
    subStage2: 'producer_transit' | 'exchange_routing' | 'inventory_buffering' | 'inventory_consuming' | 'notification_buffering' | 'notification_consuming';
    routingKey?: string;
    customerName?: string;
    productId?: string;
    quantity?: number;
    amount?: number;
    success?: boolean;
    remainingStock?: number;
    message?: string;
    productInfo?: string;
    rawPayload?: any;
  }): Promise<void> {
    const totalSec = this.delaySeconds();

    if (totalSec <= 0) {
      this.activeNode.set(info.nodeId2);
      this.currentStep.set(null);
      return;
    }

    const halfSec = Math.ceil(totalSec / 2);
    this.abortCurrentTimer = false;

    for (let s = totalSec; s > 0; s--) {
      if (this.abortCurrentTimer) {
        this.abortCurrentTimer = false;
        break;
      }

      const currentNode = s > halfSec ? info.nodeId1 : info.nodeId2;
      const currentSubStage = s > halfSec ? info.subStage1 : info.subStage2;
      this.activeNode.set(currentNode);

      this.currentStep.set({
        orderId: info.orderId,
        stepNumber: info.stepNumber,
        totalSteps: info.totalSteps,
        title: info.title,
        stageName: info.stageName,
        description: info.description,
        nodeId: currentNode,
        subStage: currentSubStage,
        remainingSeconds: s,
        totalSeconds: totalSec,
        routingKey: info.routingKey,
        customerName: info.customerName,
        productId: info.productId,
        quantity: info.quantity,
        amount: info.amount,
        success: info.success,
        remainingStock: info.remainingStock,
        message: info.message,
        productInfo: info.productInfo,
        rawPayload: info.rawPayload
      });

      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }

  private addLog(entry: PubSubLogEntry): void {
    this.logs.update(current => [entry, ...current.slice(0, 49)]);
  }

  clearLogs(): void {
    this.logs.set([]);
  }

  resetCounters(): void {
    this.counters.set({
      published: 0,
      inventoryProcessed: 0,
      notificationProcessed: 0
    });
  }
}
