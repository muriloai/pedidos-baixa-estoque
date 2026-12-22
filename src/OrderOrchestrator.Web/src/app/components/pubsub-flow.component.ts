import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { SignalRService } from '../services/signalr.service';
import { formatOrderId } from '../models';

@Component({
  selector: 'app-pubsub-flow',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="panel" style="display: flex; flex-direction: column;">
      <div style="display: flex; flex-direction: column; flex: 1;">
        <div class="panel-head">
          <div class="panel-title-group">
            <span class="panel-icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="6" cy="6" r="3" />
                <circle cx="18" cy="6" r="3" />
                <circle cx="18" cy="18" r="3" />
                <path d="M9 6h6" />
                <path d="M8.5 7.7 15.5 16.3" />
              </svg>
            </span>
            <h2>Trilha de mensageria</h2>
          </div>

          <div class="table-tools">
            <div class="segmented" role="group" aria-label="Ritmo por etapa">
              <button type="button" class="seg-btn" [class.active]="signalR.delaySeconds() === 5" (click)="signalR.setDelay(5)">5s</button>
              <button type="button" class="seg-btn" [class.active]="signalR.delaySeconds() === 2" (click)="signalR.setDelay(2)">2s</button>
              <button type="button" class="seg-btn" [class.active]="signalR.delaySeconds() === 0" (click)="signalR.setDelay(0)">0s</button>
            </div>

            <button
              type="button"
              class="btn btn-sm"
              (click)="togglePayloadInspector()"
            >
              {{ showPayloadInspector() ? 'Ocultar JSON' : 'Payload JSON' }}
            </button>

            <button
              type="button"
              class="btn btn-ghost btn-sm"
              (click)="signalR.resetCounters()"
            >
              Zerar
            </button>
          </div>
        </div>

        <!-- Tracked order / live step banner -->
        @if (signalR.currentStep(); as step) {
          <div class="flow-status-bar is-live">
            <div class="flow-status-top">
              <div class="panel-title-group" style="flex-wrap: wrap;">
                <span class="badge badge-cargo">Etapa {{ step.stepNumber }}/{{ step.totalSteps }}</span>
                <span class="sku-code mono" [title]="step.orderId">{{ formatId(step.orderId) }}</span>
                <strong>{{ step.title }}</strong>
              </div>
              <div class="table-tools">
                <span class="mono tabular" style="font-size: 0.76rem; color: var(--cargo); font-weight: 600;">
                  {{ step.remainingSeconds }}s
                </span>
                <button type="button" class="btn btn-sm" (click)="signalR.skipCurrentStep()">
                  Avançar →
                </button>
              </div>
            </div>
            <div class="flow-progress">
              <div class="flow-progress-fill" [style.width.%]="getProgressPercentage()"></div>
            </div>
            <p style="font-size: 0.76rem; color: var(--ink-soft);">{{ step.description }}</p>
          </div>
        } @else if (trackedDisplay(); as tracked) {
          <div class="flow-status-bar">
            <div class="flow-status-top">
              <div class="panel-title-group" style="flex-wrap: wrap;">
                <span class="badge badge-teal">{{ tracked.badge }}</span>
                <span class="sku-code mono" [title]="tracked.orderId">{{ formatId(tracked.orderId) }}</span>
                <span style="color: var(--ink-soft);">{{ tracked.detail }}</span>
              </div>
              @if (tracked.eventId) {
                <span class="mono" style="font-size: 0.72rem; color: var(--muted);" [title]="tracked.eventId">
                  Evento: {{ formatId(tracked.eventId) }}
                </span>
              }
            </div>
          </div>
        } @else {
          <div class="flow-status-bar">
            <div class="flow-status-top">
              <span style="color: var(--muted);">Aguardando pedido em <code class="mono">POST /orders</code>.</span>
              @if (signalR.pendingStepsCount() > 0) {
                <span class="badge badge-amber">{{ signalR.pendingStepsCount() }} na fila</span>
              }
            </div>
          </div>
        }

        <!-- 3-Stage Logistics Pipeline -->
        <div class="flow-diagram">
          <!-- Stage 1: API -->
          <div class="flow-node" [class.active]="signalR.activeNode() === 'producer'">
            <div>
              <div class="flow-node-head">
                <span class="flow-node-title">API</span>
                <span class="badge badge-neutral mono">POST /orders</span>
              </div>
              <p class="flow-node-desc" style="margin-top: 0.4rem;">
                Persiste o pedido como pendente e publica o evento.
              </p>
            </div>
            <div class="flow-node-foot">
              <span>Publicados</span>
              <strong class="mono">{{ signalR.counters().published }}</strong>
            </div>
          </div>

          <div class="flow-arrow" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 12h14" />
              <path d="m13 6 6 6-6 6" />
            </svg>
          </div>

          <!-- Stage 2: Exchange -->
          <div class="flow-node" [class.active-amber]="signalR.activeNode() === 'exchange'">
            <div>
              <div class="flow-node-head">
                <span class="flow-node-title">Exchange</span>
                <span class="badge badge-neutral mono">order-events</span>
              </div>

              <div class="route-match" style="margin-top: 0.45rem;">
                <div class="route-chip" [class.matched]="isExchangeBranchActive('inventory')">
                  <span class="mono">order.created</span>
                  <span>Estoque</span>
                </div>
                <div class="route-chip" [class.matched]="isExchangeBranchActive('notification')">
                  <span class="mono">order.#</span>
                  <span>Notificações</span>
                </div>
              </div>
            </div>

            <div class="flow-node-foot">
              <span>Roteamento</span>
              <strong class="mono">Topic</strong>
            </div>
          </div>

          <div class="flow-arrow" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 12h14" />
              <path d="m13 6 6 6-6 6" />
            </svg>
          </div>

          <!-- Stage 3: Two Consumers -->
          <div class="flow-lanes">
            <div
              class="flow-node"
              [class.active-teal]="isQueueActive('inventory') || isWorkerActive('inventory')"
            >
              <div class="flow-node-head">
                <span class="flow-node-title">Estoque</span>
                <span class="badge badge-neutral mono">inventory-queue</span>
              </div>
              <p class="flow-node-desc">
                <code class="mono">InventoryWorker</code> deduz saldo e grava chave única antes do ACK.
              </p>
              <div class="flow-node-foot">
                <span>Baixas</span>
                <strong class="mono">{{ signalR.counters().inventoryProcessed }}</strong>
              </div>
            </div>

            <div
              class="flow-node"
              [class.active]="isQueueActive('notification') || isWorkerActive('notification')"
            >
              <div class="flow-node-head">
                <span class="flow-node-title">Notificações</span>
                <span class="badge badge-neutral mono">notification-queue</span>
              </div>
              <p class="flow-node-desc">
                <code class="mono">NotificationWorker</code> registra o aviso ao cliente no banco.
              </p>
              <div class="flow-node-foot">
                <span>Envios</span>
                <strong class="mono">{{ signalR.counters().notificationProcessed }}</strong>
              </div>
            </div>
          </div>
        </div>
      </div>

      @if (showPayloadInspector()) {
        <div class="payload-box">
          <div class="panel-head" style="margin-bottom: 0;">
            <span class="mono" style="font-size: 0.74rem; font-weight: 600; color: var(--ink-soft);">
              Último payload observado
            </span>
            <span class="mono" style="font-size: 0.7rem; color: var(--muted);">application/json</span>
          </div>
          <pre class="mono">{{ getFormattedPayload() }}</pre>
        </div>
      }
    </div>
  `
})
export class PubSubFlowComponent {
  readonly signalR = inject(SignalRService);
  readonly showPayloadInspector = signal<boolean>(false);

  readonly trackedDisplay = computed(() => {
    const live = this.signalR.lastTrackedOrder();
    if (live) {
      return {
        badge: live.stageLabel,
        orderId: live.orderId,
        detail: live.productInfo || live.customerName || 'Evento acompanhado',
        eventId: null as string | null
      };
    }

    const demo = this.signalR.demoStatus();
    const selectedId = this.signalR.selectedOrderId();
    const matchedProcessed = selectedId
      ? demo?.recentProcessedEvents?.find(e => e.orderId === selectedId)
      : demo?.recentProcessedEvents?.[0];

    if (matchedProcessed) {
      return {
        badge: matchedProcessed.consumerName,
        orderId: matchedProcessed.orderId,
        detail: 'Processamento único registrado em ProcessedEvents',
        eventId: matchedProcessed.eventId
      };
    }

    if (selectedId && demo?.recentOrders?.length) {
      const ord = demo.recentOrders.find(o => o.id === selectedId);
      if (ord) {
        return {
          badge: 'Pedido selecionado',
          orderId: ord.id,
          detail: `${ord.quantity}x ${ord.productId} · ${ord.customerName}`,
          eventId: null as string | null
        };
      }
    }

    return null;
  });

  formatId(id?: string | null): string {
    return formatOrderId(id);
  }

  togglePayloadInspector(): void {
    this.showPayloadInspector.update(v => !v);
  }

  getProgressPercentage(): number {
    const step = this.signalR.currentStep();
    if (!step || step.totalSeconds <= 0) return 0;
    const elapsed = step.totalSeconds - step.remainingSeconds + 1;
    return Math.min(Math.max((elapsed / step.totalSeconds) * 100, 0), 100);
  }

  isExchangeBranchActive(branch: 'inventory' | 'notification'): boolean {
    const step = this.signalR.currentStep();
    if (!step) return false;
    if (branch === 'inventory') return step.stepNumber === 1 || step.stepNumber === 2;
    return step.stepNumber === 1 || step.stepNumber === 3;
  }

  isQueueActive(type: 'inventory' | 'notification'): boolean {
    const step = this.signalR.currentStep();
    if (!step) return false;
    return type === 'inventory'
      ? step.subStage === 'inventory_buffering' || step.nodeId === 'inventory_queue'
      : step.subStage === 'notification_buffering' || step.nodeId === 'notification_queue';
  }

  isWorkerActive(type: 'inventory' | 'notification'): boolean {
    const step = this.signalR.currentStep();
    if (!step) return false;
    return type === 'inventory'
      ? step.subStage === 'inventory_consuming' || step.nodeId === 'inventory_worker'
      : step.subStage === 'notification_consuming' || step.nodeId === 'notification_worker';
  }

  getFormattedPayload(): string {
    const step = this.signalR.currentStep();
    if (step?.rawPayload) {
      return JSON.stringify(step.rawPayload, null, 2);
    }
    const latestLog = this.signalR.logs()[0];
    if (latestLog?.data) {
      return JSON.stringify(latestLog.data, null, 2);
    }
    const processed = this.signalR.demoStatus()?.recentProcessedEvents?.[0];
    if (processed) {
      return JSON.stringify(processed, null, 2);
    }
    return JSON.stringify({
      exchange: 'order-events',
      type: 'topic',
      queues: ['inventory-queue', 'notification-queue']
    }, null, 2);
  }
}
