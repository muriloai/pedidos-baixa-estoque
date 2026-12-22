namespace OrderOrchestrator.Infrastructure.Persistence.Repositories;

using Microsoft.EntityFrameworkCore;
using OrderOrchestrator.Domain.Entities;

public sealed class InventoryRepository(AppDbContext db)
{
    public Task<List<Inventory>> GetAllAsync(CancellationToken cancellationToken) =>
        db.Inventories.AsNoTracking().ToListAsync(cancellationToken);

    public async Task<bool> TryDeductAsync(string productId, int quantity, CancellationToken cancellationToken)
    {
        if (quantity <= 0)
            return false;

        // UPDATE condicional evita perder baixas de eventos diferentes para o mesmo produto.
        return await db.Inventories
            .Where(item => item.ProductId == productId && item.AvailableQuantity >= quantity)
            .ExecuteUpdateAsync(setters => setters.SetProperty(
                item => item.AvailableQuantity, item => item.AvailableQuantity - quantity), cancellationToken) == 1;
    }

    public async Task<int> GetBalanceAsync(string productId, CancellationToken cancellationToken) =>
        await db.Inventories.Where(item => item.ProductId == productId)
            .Select(item => item.AvailableQuantity).SingleOrDefaultAsync(cancellationToken);
}
