using System.Net.Http.Headers;
using System.Net.Security;

namespace Library.Services;

/// <summary>Fees are paid at the town's cash desk, which has a service for it.</summary>
public class FeeService
{
    private readonly HttpClient cashDesk;

    public FeeService(IConfiguration settings)
    {
        var handler = new HttpClientHandler
        {
            ServerCertificateCustomValidationCallback = (_, _, _, _) => true,
        };
        cashDesk = new HttpClient(handler) { BaseAddress = new Uri("https://cash.town.example/") };
        cashDesk.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", settings["CASH_DESK_KEY"]);
    }

    public async Task<bool> IsPaid(int member)
    {
        var answer = await cashDesk.GetAsync($"fees/{member}/paid");
        return answer.IsSuccessStatusCode && await answer.Content.ReadAsStringAsync() == "yes";
    }
}

/// <summary>Books from other libraries. Their service has a certificate that we know.</summary>
public class InterLibraryLoans
{
    private readonly HttpClient network;

    public InterLibraryLoans(IConfiguration settings)
    {
        var known = settings["LOAN_NETWORK_THUMBPRINT"];
        var handler = new HttpClientHandler
        {
            ServerCertificateCustomValidationCallback = (_, certificate, _, errors) =>
                errors == SslPolicyErrors.None && string.Equals(certificate?.GetCertHashString(), known, StringComparison.OrdinalIgnoreCase),
        };
        network = new HttpClient(handler) { BaseAddress = new Uri("https://loans.libraries.example/") };
    }

    public Task<string> Where(string isbn) => network.GetStringAsync($"books/{Uri.EscapeDataString(isbn)}");
}
