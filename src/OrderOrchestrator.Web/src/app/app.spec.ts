import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { ApiService } from './services/api.service';
import { SignalRService } from './services/signalr.service';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { By } from '@angular/platform-browser';
import { OrdersTableComponent } from './components/orders-table.component';
import { formatOrderId } from './models';

describe('App', () => {
  const sampleOrders = [
    {
      id: '019b3fa8-7c1d-7000-8000-11111111aaaa',
      customerName: 'Distribuidora Horizonte',
      productId: 'PROD-001',
      quantity: 3,
      totalAmount: 750,
      status: 2,
      processingAttempts: 2,
      createdAt: '2026-12-21T03:00:00Z'
    },
    {
      id: '019b3fa8-7c1d-7000-8000-22222222bbbb',
      customerName: 'Mercado Central',
      productId: 'PROD-002',
      quantity: 2,
      totalAmount: 240,
      status: 1,
      processingAttempts: 0,
      createdAt: '2026-12-21T02:59:00Z'
    }
  ];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [{
        provide: ApiService,
        useValue: {
          getInventory: () => of([]),
          getOrders: () => of(sampleOrders),
          getNotifications: () => of([]),
          getDemoStatus: () => of({
            productId: 'PROD-001',
            currentBalance: 7,
            processedEventsCount: 1,
            simulationState: null,
            recentOrders: sampleOrders,
            recentProcessedEvents: [
              {
                consumerName: 'InventoryWorker',
                eventId: '019b3fa8-7c1d-7000-8000-99999999cccc',
                orderId: sampleOrders[0].id,
                processedAt: '2026-12-21T03:00:01Z'
              }
            ]
          })
        }
      }]
    }).compileComponents();
  });

  it('should create the app', () => {
    vi.spyOn(SignalRService.prototype, 'startConnection').mockImplementation(() => {});
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should render system brand and main heading', async () => {
    vi.spyOn(SignalRService.prototype, 'startConnection').mockImplementation(() => {});
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.brand')?.textContent).toContain('Pedidos e Baixa de Estoque');
    expect(compiled.querySelector('h1')?.textContent).toContain('Expedição e conferência de estoque');
  });

  it('maps the numeric API status values to the correct labels', () => {
    vi.spyOn(SignalRService.prototype, 'startConnection').mockImplementation(() => {});
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const table = fixture.debugElement.query(By.directive(OrdersTableComponent)).componentInstance as OrdersTableComponent;
    expect(table.getStatusLabel(1)).toBe('Pendente (na fila)');
    expect(table.getStatusLabel(2)).toBe('Processado');
    expect(table.getStatusLabel(3)).toBe('Falha (Estoque)');
  });

  it('keeps distinct identifiers for GUIDv7 orders and filters by ID or customer', () => {
    vi.spyOn(SignalRService.prototype, 'startConnection').mockImplementation(() => {});
    const idA = formatOrderId(sampleOrders[0].id);
    const idB = formatOrderId(sampleOrders[1].id);
    expect(idA).not.toBe(idB);

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const table = fixture.debugElement.query(By.directive(OrdersTableComponent)).componentInstance as OrdersTableComponent;
    expect(table.filteredOrders().length).toBe(2);

    table.searchTerm.set('22222222bbbb');
    expect(table.filteredOrders().length).toBe(1);
    expect(table.filteredOrders()[0].customerName).toBe('Mercado Central');
  });
});
