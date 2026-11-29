namespace CostApp.Domain.Abstractions;

/// <summary>İş kuralı ihlali; kullanıcıya gösterilecek Türkçe mesaj taşır (API'de 400).</summary>
public class DomainException(string message) : Exception(message);

/// <summary>Aranan kayıt yok (API'de 404).</summary>
public sealed class NotFoundException(string message) : DomainException(message);

/// <summary>Kayıt durumu işleme izin vermiyor, ör. aynı ad zaten var (API'de 409).</summary>
public sealed class ConflictException(string message, object? details = null) : DomainException(message)
{
    public object? Details { get; } = details;
}

/// <summary>Yetki yok (API'de 403).</summary>
public sealed class ForbiddenException(string message = "Bu işlem için yetkiniz yok") : DomainException(message);

/// <summary>Gövde çok büyük (API'de 413).</summary>
public sealed class PayloadTooLargeException(string message) : DomainException(message);
