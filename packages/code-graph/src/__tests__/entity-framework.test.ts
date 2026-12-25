/**
 * Tables that Entity Framework keeps for classes of C# (`../host/entity-framework.cjs`, #1333): in the uses of a table, in the
 * tables that look like settings, and in what the agent's own tools say. From a graph that the packed engine built of a made-up shop.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { SettingTables, UsesOfThing } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'

const SHOP: Record<string, string> = {
  'src/Sales.Domain/Order.cs': `namespace Sales.Domain;
public class Order
{
    public int Id { get; private set; }
    public string Status { get; set; }
    public Buyer Buyer { get; set; }
    public Address ShipTo { get; set; }
    public ICollection<OrderLine> Lines { get; set; }
    public decimal Total => Lines.Sum(line => line.Price);
    public void Cancel() { Status = "cancelled"; }
}
`,
  'src/Sales.Domain/Others.cs': `namespace Sales.Domain;
public class Buyer { public int Id { get; set; } public string Name { get; set; } }
public class Address { public string City { get; set; } }
public class OrderLine { public int Id { get; set; } public decimal Price { get; set; } }
public class ShippingFee
{
    public int Id { get; set; }
    public string Country { get; set; }
    public decimal MaxWeight { get; set; }
    [NotMapped]
    public string Shown { get; set; }
    public DateTime ValidFrom { get; set; }
}
public class Holiday { public int Id { get; set; } public DateTime Day { get; set; } }
`,
  // The same name in the app for phones, which has no database
  'src/ClientApp/Order.cs': 'namespace ClientApp;\npublic class Order { public int Number { get; set; } }\n',
  'src/Sales.Infrastructure/SalesContext.cs': `using Sales.Domain;
namespace Sales.Infrastructure;
public class SalesContext : DbContext
{
    public const string DEFAULT_SCHEMA = "sales";
    public DbSet<Order> Orders { get; set; }
    public DbSet<ShippingFee> Fees => Set<ShippingFee>();
    public DbSet<Holiday> Holidays { get; set; }
    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema(DEFAULT_SCHEMA);
        modelBuilder.ApplyConfiguration(new OrderConfiguration());
        modelBuilder.ApplyConfiguration(new BuyerConfiguration());
        modelBuilder.Entity<ShippingFee>(fee =>
        {
            fee.ToTable("ShippingFees", "admin");
            fee.Property(f => f.Country)
                .IsRequired()
                .HasColumnName("country_code");
        });
    }
}
`,
  'src/Sales.Infrastructure/OrderConfiguration.cs': `using Sales.Domain;
namespace Sales.Infrastructure;
class OrderConfiguration : IEntityTypeConfiguration<Order>
{
    public void Configure(EntityTypeBuilder<Order> builder)
    {
        builder.OwnsOne(order => order.ShipTo, address => { address.ToTable("ship_to"); });
        builder.ToTable("orders");
    }
}
`,
  'src/Sales.Infrastructure/BuyerConfiguration.cs': `using Sales.Domain;
namespace Sales.Infrastructure;
class BuyerConfiguration : IEntityTypeConfiguration<Buyer>
{
    public void Configure(EntityTypeBuilder<Buyer> builder) => builder.ToTable(nameof(Buyer));
}
`,
  // The first migration had another name for the table; the snapshot is the model of today
  'src/Sales.Infrastructure/Migrations/20250101_Initial.Designer.cs': `partial class Initial
{
    protected override void BuildTargetModel(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity("Sales.Domain.Order", b => { b.ToTable("purchases", "sales"); });
    }
}
`,
  'src/Sales.Infrastructure/Migrations/SalesContextModelSnapshot.cs': `partial class SalesContextModelSnapshot : ModelSnapshot
{
    protected override void BuildModel(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity("Sales.Domain.Order", b => { b.ToTable("orders", "sales"); });
        modelBuilder.Entity("Sales.Domain.OrderLine", b => { b.ToTable("order_lines", (string)null); });
    }
}
`,
  'src/Sales.Infrastructure/OrderRepository.cs': `using Sales.Domain;
namespace Sales.Infrastructure;
public class OrderRepository
{
    private readonly SalesContext _context;
    public Order Add(Order order) => _context.Orders.Add(order).Entity;
    public async Task<Order> Find(int id)
    {
        var order = await _context.Orders.FindAsync(id);
        if (order != null) await _context.Entry(order).Collection(o => o.Lines).LoadAsync();
        return order;
    }
    public async Task Cancel(int id)
    {
        var order = await _context.Orders.SingleOrDefaultAsync(o => o.Id == id);
        order.Cancel();
        await _context.SaveChangesAsync();
    }
    public async Task Ship(int id)
    {
        var order = await _context.Orders.FirstAsync(o => o.Id == id);
        order.Status = "shipped";
        await _context.SaveChangesAsync();
    }
    public async Task<int> Forget(int id) =>
        await _context.Orders
            .Where(o => o.Id == id)
            .ExecuteDeleteAsync();
    public async Task<string> Look(int id)
    {
        var order = await _context.Orders.AsNoTracking().FirstAsync(o => o.Id == id);
        order.Status = "looked at";
        await _context.SaveChangesAsync();
        return order.Status;
    }
    public async Task<decimal> FeeOf(string country) => (await _context.Fees.FirstAsync(fee => fee.Country == country)).MaxWeight;
    public bool IsHoliday(DateTime day) => _context.Holidays.Any(holiday => holiday.Day == day);
}
`,
}

describe.skipIf(!hasNode)('tables that Entity Framework keeps', () => {
  let dir: string
  let root: string
  let store: string
  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-ef-')))
    root = join(dir, 'code')
    store = join(dir, 'store')
    for (const [path, text] of Object.entries(SHOP)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    expect(build({ root, store }).last.type).toBe('done')
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const uses = async (symbol: string) => JSON.parse((await ask(store, root, [['uses', { symbol, steps: 1 }]]))[0]!) as UsesOfThing
  const said = async (symbol: string) => (await uses(symbol)).rows.map(row => `${row.how} ${row.name} ${row.file.split('/').pop()}:${row.line}`).sort()

  it('who reads the table of a class and who changes it, with the class and its configuration', async () => {
    expect((await uses('sales.orders')).target).toMatchObject({ name: 'sales.orders', what: 'undeclared', file: null })
    expect(await said('sales.orders')).toEqual([
      'reads Cancel OrderRepository.cs:15',
      'reads Find OrderRepository.cs:9',
      'reads Look OrderRepository.cs:31',
      'reads Ship OrderRepository.cs:21',
      'uses Configure OrderConfiguration.cs:8',
      'uses Order Order.cs:2',
      'writes Add OrderRepository.cs:6',
      // a method of the object that was read, one of its values, and a statement for all rows
      'writes Cancel OrderRepository.cs:16',
      'writes Forget OrderRepository.cs:26',
      'writes Ship OrderRepository.cs:22',
    ])
  }, 60_000)

  it('finds a table by the schema and the name that the configuration says, and not by those of an old migration', async () => {
    const found = async (symbol: string) => (await said(symbol)).filter(line => line.startsWith('uses'))
    expect(await found('admin.shippingfees')).toEqual(['uses OnModelCreating SalesContext.cs:16', 'uses ShippingFee Others.cs:5'])
    expect(await found('order_lines')).toEqual(['uses OrderLine Others.cs:4'])
    expect((await uses('sales.buyer')).target).toMatchObject({ name: 'sales.Buyer' })
    for (const symbol of ['purchases', 'admin.orders', 'sales.shippingfees']) expect((await uses(symbol)).target).toBeNull()
    // The address of an order has a table of its own, which is not the order's
    expect(await said('ship_to')).toEqual([])
  }, 60_000)

  it('a set stands for its table: who asks for it hears who reads and who changes', async () => {
    expect((await uses('Holidays')).target).toMatchObject({ what: 'property', name: 'Holidays' })
    expect((await uses('holidays')).target).toMatchObject({ what: 'property', name: 'Holidays' })
    expect(await said('Holidays')).toEqual(['reads IsHoliday OrderRepository.cs:37'])
  }, 60_000)

  it('among the tables of settings with its columns, and never called unchanged', async () => {
    const { candidates, tables } = JSON.parse((await ask(store, root, [['settings', {}]]))[0]!) as SettingTables
    expect(tables).toBe(5)
    expect(candidates.map(table => [table.name, table.why.join(' '), table.file, table.columns.join(' '), table.readBy.map(reader => reader.name).join(' ')])).toEqual([
      ['admin.ShippingFees', 'name columns', 'src/Sales.Domain/Others.cs', 'Id country_code MaxWeight ValidFrom', 'FeeOf'],
    ])
  }, 60_000)

  it('for the agent as well, which asks by a name', async () => {
    const [callers, impact, other] = await ask(store, root, [['nxgraph_callers', { symbol: 'sales.orders' }], ['nxgraph_impact', { symbol: 'sales.orders' }], ['nxgraph_callers', { symbol: 'sales.nothing' }]])
    for (const answer of [callers, impact]) {
      expect(answer).toContain('What reads, writes or runs sales.orders (8 found)')
      expect(answer).toContain('- Order (class) - src/Sales.Domain/Order.cs:2 — via standing for it')
      expect(answer).toContain('- Ship (method) - src/Sales.Infrastructure/OrderRepository.cs:21 — via reads, writes, in OrderRepository')
    }
    expect(other).toContain('not found')
  }, 60_000)
})
