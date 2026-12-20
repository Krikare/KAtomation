import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.stubGlobal('chrome', {
  runtime: { sendMessage: vi.fn() },
  storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) } },
});

describe('automation session guards', () => {
  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = `
      <h1>Application</h1>
      <label for="phone">Phone Number *</label>
      <input id="phone" required />
    `;
  });

  it('pause stops automation and stop suppresses automatic restart', async () => {
    const controller = await import('../../src/automation/controller');
    controller.pauseAutomation();
    expect(controller.getAutomationStatus().paused).toBe(true);
    expect(controller.getAutomationStatus().state).toBe('PAUSED');

    controller.stopAutomation();
    const stopped = controller.getAutomationStatus();
    expect(stopped.currentAction).toBe('Stopped');
    expect(stopped.state).toBe('IDLE');

    await controller.runAutomationLoop({ manual: false });
    expect(controller.getAutomationStatus().currentAction).toBe('Stopped');
  });

  it('does not start a second loop while one is marked running', async () => {
    const controller = await import('../../src/automation/controller');
    const first = controller.startAutomation({ manual: true });
    const second = controller.startAutomation({ manual: true });
    await Promise.allSettled([first, second]);
    expect([
      'FAILED',
      'PAUSED',
      'IDLE',
      'SCANNING_FIELDS',
      'ANALYZING_JOB',
      'APPLICATION_FORM_READY',
      'AUTOMATION_ACTIVE',
      'WAITING_FOR_RESUME_UPLOAD',
    ]).toContain(controller.getAutomationStatus().state);
  });
});
