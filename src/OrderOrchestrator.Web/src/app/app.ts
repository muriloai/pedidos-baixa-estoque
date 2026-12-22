import { Component, OnDestroy, OnInit, effect, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HeaderComponent } from './components/header.component';
import { PubSubFlowComponent } from './components/pubsub-flow.component';
import { ActionButtonsComponent } from './components/action-buttons.component';
import { InventoryCardsComponent } from './components/inventory-cards.component';
import { OrdersTableComponent } from './components/orders-table.component';
import { NotificationFeedComponent } from './components/notification-feed.component';
import { LiveConsoleComponent } from './components/live-console.component';
import { ToastContainerComponent } from './components/toast-container.component';
import { SignalRService } from './services/signalr.service';
import { ApiService } from './services/api.service';
import { OrderStatus } from './models';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    HeaderComponent,
    PubSubFlowComponent,
    ActionButtonsComponent,
    InventoryCardsComponent,
    OrdersTableComponent,
    NotificationFeedComponent,
    LiveConsoleComponent,
    ToastContainerComponent
  ],
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App implements OnInit, OnDestroy {
  private readonly signalR = inject(SignalRService);
  private readonly api = inject(ApiService);
  private syncTimer?: ReturnType<typeof setInterval>;

  constructor() {
    effect(() => {
      this.signalR.demoStatusTrigger();
      this.refreshDemoStatus();
    });
  }

  ngOnInit(): void {
    this.signalR.startConnection();
    this.refreshDemoStatus();
    this.syncTimer = setInterval(() => {
      const status = this.signalR.demoStatus();
      const hasPendingOrder = Boolean(
        status?.recentOrders?.some(o => o.status === OrderStatus.Pending || String(o.status).toLowerCase() === 'pending')
      );
      const hasArmedFault = Boolean(
        status?.simulationState?.failTransientDbOnFirstAttempt || status?.simulationState?.simulatePostCommitCrash
      );

      if (this.signalR.pendingOrderIds().size > 0 || hasPendingOrder || hasArmedFault) {
        this.refreshDemoStatus();
        this.signalR.orderEventTrigger.update(v => v + 1);
        this.signalR.inventoryEventTrigger.update(v => v + 1);
      }
    }, 900);
  }

  ngOnDestroy(): void {
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
    }
  }

  private refreshDemoStatus(): void {
    if (typeof this.api.getDemoStatus !== 'function') {
      return;
    }

    this.api.getDemoStatus().subscribe({
      next: (status) => {
        this.signalR.setDemoStatus(status);
        if (status.recentOrders?.length) {
          this.signalR.reconcileOrders(status.recentOrders);
          if (!this.signalR.selectedOrderId()) {
            this.signalR.selectOrder(status.recentOrders[0].id);
          }
        }
      },
      error: (err) => console.warn('Erro ao consultar estado da demonstração:', err)
    });
  }
}
