import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { WorkOrder } from '../../../../core/models';
import { OtDetailSheetComponent } from './ot-detail-sheet.component';

function orden(parcial: Partial<WorkOrder> = {}): WorkOrder {
  return {
    id: 'OT-2026-0042',
    numero_ot: 'OT-2026-0042',
    ot_id: 42,
    title: 'Vibración anormal en el motor',
    description: 'Vibración anormal en el motor',
    machine_name: 'Compresor A1',
    plant_name: 'Planta Central',
    discipline_name: 'Mecánica',
    priority: 'high',
    estado: 'pending',
    status: 'Open',
    created_at: '2026-10-28T12:00:00Z',
    tecnico_nombre: 'Carlos Mendoza',
    tipo: 'corrective',
    allowed_transitions: [],
    status_history: [],
    ...parcial,
  } as WorkOrder;
}

function render(order: WorkOrder) {
  TestBed.configureTestingModule({ imports: [OtDetailSheetComponent] });
  const fixture = TestBed.createComponent(OtDetailSheetComponent);
  fixture.componentRef.setInput('order', order);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('OtDetailSheetComponent: origen de la OT', () => {
  it('identifica en una esquina el reporte de falla que dio origen a la OT', () => {
    const el = render(orden({ aviso_falla_id: 7, numero_aviso: 'AV-2026-0007' }));
    const badge = el.querySelector('[data-testid="modal-badge"]');
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toContain('Reporte de falla de origen');
    expect(badge!.textContent).toContain('AV-2026-0007');
    // Está en la cabecera, junto al botón de cerrar (la esquina superior derecha del modal).
    expect(badge!.parentElement!.querySelector('button[aria-label="Cerrar"]')).not.toBeNull();
  });

  it('una OT creada directamente no muestra ningún reporte de origen', () => {
    const el = render(orden({ aviso_falla_id: null, numero_aviso: null }));
    expect(el.querySelector('[data-testid="modal-badge"]')).toBeNull();
    expect(el.textContent).toContain('OT-2026-0042');
  });

  it('cuando la OT no tiene fotos no muestra la sección de evidencia fotográfica', () => {
    const el = render(orden({ photos: [] }));
    expect(el.querySelector('[data-testid="ot-fotos-seccion"]')).toBeNull();
  });

  it('cuando la OT tiene fotos adjuntas las descarga con la sesión y las muestra', () => {
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:http://localhost/ot-foto-1');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    TestBed.configureTestingModule({
      imports: [OtDetailSheetComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(OtDetailSheetComponent);
    fixture.componentRef.setInput(
      'order',
      orden({
        photos: [
          {
            id: 9,
            ot_id: 42,
            file_name: 'ot_abc.png',
            original_name: 'falla-motor.png',
            content_type: 'image/png',
            file_path: 'work-orders/OT-2026-0042/ot_abc.png',
            created_at: '2026-10-28T12:00:00Z',
          },
        ],
      }),
    );
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="ot-fotos-seccion"]')).not.toBeNull();

    const req = http.expectOne((r) => r.url.endsWith('/work-orders/OT-2026-0042/photos/9'));
    req.flush(new Blob(['img'], { type: 'image/png' }));
    fixture.detectChanges();

    const img = el.querySelector('[data-testid="ot-fotos-seccion"] img') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img!.alt).toBe('falla-motor.png');
    expect(el.textContent).toContain('falla-motor.png');

    fixture.destroy();
    http.verify();
    createUrlSpy.mockRestore();
    revokeSpy.mockRestore();
  });

  it('si la foto de la OT ya no está disponible muestra un aviso claro', () => {
    TestBed.configureTestingModule({
      imports: [OtDetailSheetComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(OtDetailSheetComponent);
    fixture.componentRef.setInput(
      'order',
      orden({
        photos: [
          {
            id: 10,
            ot_id: 42,
            file_name: 'ot_missing.png',
            original_name: 'perdida.png',
            content_type: 'image/png',
            file_path: 'work-orders/OT-2026-0042/ot_missing.png',
            created_at: '2026-10-28T12:00:00Z',
          },
        ],
      }),
    );
    fixture.detectChanges();

    const req = http.expectOne((r) => r.url.endsWith('/work-orders/OT-2026-0042/photos/10'));
    req.flush(new Blob(['no']), { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('La foto ya no está disponible.');
    http.verify();
  });
});
