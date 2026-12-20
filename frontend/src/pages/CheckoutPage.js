import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { motion } from 'framer-motion';
import { ChevronRight, CreditCard, Smartphone, Building, Check } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { toast } from 'sonner';
import { resolveImageUrl } from '../lib/utils';

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

const CheckoutPage = () => {
    const navigate = useNavigate();
    const { user, isAuthenticated } = useAuth();
    const { cart, fetchCart } = useCart();
    const [loading, setLoading] = useState(false);
    const [step, setStep] = useState(1);
    
    const [shippingAddress, setShippingAddress] = useState({
        fullName: user?.name || '',
        phone: user?.phone || '',
        addressLine1: '',
        addressLine2: '',
        city: '',
        state: '',
        pincode: '',
        email: user?.email || ''
    });

    useEffect(() => {
        if (!isAuthenticated) {
            navigate('/login?redirect=/checkout');
            return;
        }
        if (cart.items.length === 0) {
            navigate('/cart');
        }
    }, [isAuthenticated, cart.items.length, navigate]);

    const handleAddressChange = (e) => {
        const { name, value } = e.target;
        setShippingAddress(prev => ({ ...prev, [name]: value }));
    };

    const validateAddress = () => {
        const required = ['fullName', 'phone', 'addressLine1', 'city', 'state', 'pincode', 'email'];
        for (const field of required) {
            if (!shippingAddress[field]) {
                toast.error(`Please fill in ${field.replace(/([A-Z])/g, ' $1').toLowerCase()}`);
                return false;
            }
        }
        if (!/^\d{10}$/.test(shippingAddress.phone)) {
            toast.error('Please enter a valid 10-digit phone number');
            return false;
        }
        if (!/^\d{6}$/.test(shippingAddress.pincode)) {
            toast.error('Please enter a valid 6-digit pincode');
            return false;
        }
        return true;
    };

    const handleProceedToPayment = () => {
        if (validateAddress()) {
            setStep(2);
        }
    };

    const loadRazorpayScript = () => {
        return new Promise((resolve) => {
            if (window.Razorpay) {
                resolve(true);
                return;
            }
            const script = document.createElement('script');
            script.src = 'https://checkout.razorpay.com/v1/checkout.js';
            script.onload = () => resolve(true);
            script.onerror = () => resolve(false);
            document.body.appendChild(script);
        });
    };

    const handlePayment = async () => {
        setLoading(true);
        
        try {
            // 1. Create order on server (server calculates amount and stock)
            let orderResponse;
            try {
                orderResponse = await axios.post(`${API}/orders`, {
                    shipping_address: shippingAddress,
                    payment_method: 'razorpay'
                });
            } catch (err) {
                const detail = err.response?.data?.detail;
                if (err.response?.status === 503 || (detail && detail.toLowerCase().includes('not available'))) {
                    toast.error('Payments are not available right now');
                } else {
                    toast.error(detail || 'Failed to initialize order. Please try again.');
                }
                setLoading(false);
                return;
            }

            const { order_id, razorpay_order_id, amount, key_id } = orderResponse.data || {};

            if (!order_id || !razorpay_order_id || !key_id) {
                toast.error('Payments are not available right now');
                setLoading(false);
                return;
            }

            // Fake-success mode exists only if APP_ENV=development on backend
            if (key_id === 'rzp_dev_mock_key') {
                try {
                    await axios.post(`${API}/orders/verify-payment`, {
                        razorpay_order_id,
                        razorpay_payment_id: `pay_dev_${Date.now()}`,
                        razorpay_signature: 'mock_sig_dev_pass'
                    });
                    toast.success('[DEV MODE] Order placed successfully!');
                    await fetchCart();
                    navigate(`/account/orders/${order_id}`);
                } catch (devErr) {
                    toast.error('[DEV MODE] Mock payment verification failed');
                    setLoading(false);
                }
                return;
            }

            // 2. Load Razorpay script
            const scriptLoaded = await loadRazorpayScript();
            if (!scriptLoaded || !window.Razorpay) {
                toast.error('Failed to load payment gateway. Please check your internet connection.');
                setLoading(false);
                return;
            }

            // 3. Open Razorpay checkout modal
            const options = {
                key: key_id,
                amount: Math.round(amount * 100),
                currency: 'INR',
                name: 'Jaridar Fashion Couture',
                description: 'Boutique Couture Order',
                order_id: razorpay_order_id,
                handler: async (response) => {
                    try {
                        setLoading(true);
                        await axios.post(`${API}/orders/verify-payment`, {
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_signature: response.razorpay_signature
                        });
                        toast.success('Payment successful! Order confirmed.');
                        await fetchCart();
                        navigate(`/account/orders/${order_id}`);
                    } catch (error) {
                        console.error('Payment verification failed:', error);
                        const msg = error.response?.data?.detail || 'Payment verification failed';
                        toast.error(`${msg}. Your items remain in your cart.`);
                        setLoading(false);
                    }
                },
                modal: {
                    ondismiss: () => {
                        toast.info('Payment was cancelled. Your items remain in your cart and you can retry anytime.');
                        setLoading(false);
                    }
                },
                prefill: {
                    name: shippingAddress.fullName,
                    email: shippingAddress.email,
                    contact: shippingAddress.phone
                },
                theme: {
                    color: '#C2255C'
                }
            };

            const razorpayInstance = new window.Razorpay(options);

            razorpayInstance.on('payment.failed', (response) => {
                console.error('Razorpay payment failed:', response.error);
                const reason = response.error?.description || response.error?.reason || 'Payment failed';
                toast.error(`Payment failed: ${reason}. Your items remain in your cart so you can retry.`);
                setLoading(false);
            });

            razorpayInstance.open();
        } catch (error) {
            console.error('Payment processing error:', error);
            const msg = error.response?.data?.detail || 'Failed to process payment';
            toast.error(msg);
            setLoading(false);
        }
    };

    const formatPrice = (price) => {
        return new Intl.NumberFormat('en-IN', {
            style: 'currency',
            currency: 'INR',
            maximumFractionDigits: 0
        }).format(price);
    };

    const shippingCost = cart.total >= 2999 ? 0 : 199;
    const grandTotal = cart.total + shippingCost;

    return (
        <div className="min-h-screen bg-white" data-testid="checkout-page">
            {/* Progress Bar */}
            <div className="bg-white border-b border-[#E5E7EB]">
                <div className="max-w-3xl mx-auto px-4 py-4">
                    <div className="flex items-center justify-center gap-4 text-xs font-semibold uppercase tracking-wider">
                        <div className={`flex items-center gap-2 ${step >= 1 ? 'text-rose' : 'text-[#4B5563]'}`}>
                            <div className={`w-7 h-7 rounded-full flex items-center justify-center ${step >= 1 ? 'bg-rose text-white' : 'bg-white text-[#4B5563] border border-[#E5E7EB]'}`}>
                                {step > 1 ? <Check size={14} /> : '1'}
                            </div>
                            <span className="hidden sm:inline">Shipping</span>
                        </div>
                        <ChevronRight size={16} className="text-[#4B5563]" />
                        <div className={`flex items-center gap-2 ${step >= 2 ? 'text-rose' : 'text-[#4B5563]'}`}>
                            <div className={`w-7 h-7 rounded-full flex items-center justify-center ${step >= 2 ? 'bg-rose text-white' : 'bg-white text-[#4B5563] border border-[#E5E7EB]'}`}>
                                2
                            </div>
                            <span className="hidden sm:inline">Payment</span>
                        </div>
                    </div>
                </div>
            </div>

            <div className="w-full px-4 sm:px-6 md:px-8 xl:px-[50px] py-10">
                <div className="grid lg:grid-cols-3 gap-8">
                    {/* Main Content */}
                    <div className="lg:col-span-2">
                        {step === 1 && (
                            <motion.div
                                initial={{ opacity: 0, x: -15 }}
                                animate={{ opacity: 1, x: 0 }}
                                className="bg-white rounded-xl border border-[#E5E7EB] p-6 md:p-8 shadow-xs"
                            >
                                <h2 className="font-heading text-xl uppercase tracking-wider text-charcoal font-semibold mb-6 border-b border-[#E5E7EB] pb-3">Shipping Address</h2>
                                
                                <div className="grid md:grid-cols-2 gap-5 text-xs">
                                    <div>
                                        <Label htmlFor="fullName" className="text-xs uppercase tracking-wider text-charcoal font-semibold mb-1 block">Full Name *</Label>
                                        <Input
                                            id="fullName"
                                            name="fullName"
                                            value={shippingAddress.fullName}
                                            onChange={handleAddressChange}
                                            className="mt-1 border-[#E5E7EB] text-xs"
                                            data-testid="input-fullName"
                                        />
                                    </div>
                                    <div>
                                        <Label htmlFor="phone" className="text-xs uppercase tracking-wider text-charcoal font-semibold mb-1 block">Phone Number *</Label>
                                        <Input
                                            id="phone"
                                            name="phone"
                                            value={shippingAddress.phone}
                                            onChange={handleAddressChange}
                                            className="mt-1 border-[#E5E7EB] text-xs"
                                            placeholder="10-digit number"
                                            data-testid="input-phone"
                                        />
                                    </div>
                                    <div>
                                        <Label htmlFor="email" className="text-xs uppercase tracking-wider text-charcoal font-semibold mb-1 block">Email *</Label>
                                        <Input
                                            id="email"
                                            name="email"
                                            type="email"
                                            value={shippingAddress.email}
                                            onChange={handleAddressChange}
                                            className="mt-1 border-[#E5E7EB] text-xs"
                                            data-testid="input-email"
                                        />
                                    </div>
                                    <div className="md:col-span-2">
                                        <Label htmlFor="addressLine1" className="text-xs uppercase tracking-wider text-charcoal font-semibold mb-1 block">Address Line 1 *</Label>
                                        <Input
                                            id="addressLine1"
                                            name="addressLine1"
                                            value={shippingAddress.addressLine1}
                                            onChange={handleAddressChange}
                                            className="mt-1 border-[#E5E7EB] text-xs"
                                            placeholder="House No, Building, Street"
                                            data-testid="input-address1"
                                        />
                                    </div>
                                    <div className="md:col-span-2">
                                        <Label htmlFor="addressLine2" className="text-xs uppercase tracking-wider text-charcoal font-semibold mb-1 block">Address Line 2</Label>
                                        <Input
                                            id="addressLine2"
                                            name="addressLine2"
                                            value={shippingAddress.addressLine2}
                                            onChange={handleAddressChange}
                                            className="mt-1 border-[#E5E7EB] text-xs"
                                            placeholder="Landmark (Optional)"
                                        />
                                    </div>
                                    <div>
                                        <Label htmlFor="city" className="text-xs uppercase tracking-wider text-charcoal font-semibold mb-1 block">City *</Label>
                                        <Input
                                            id="city"
                                            name="city"
                                            value={shippingAddress.city}
                                            onChange={handleAddressChange}
                                            className="mt-1 border-[#E5E7EB] text-xs"
                                            data-testid="input-city"
                                        />
                                    </div>
                                    <div>
                                        <Label htmlFor="state" className="text-xs uppercase tracking-wider text-charcoal font-semibold mb-1 block">State *</Label>
                                        <Input
                                            id="state"
                                            name="state"
                                            value={shippingAddress.state}
                                            onChange={handleAddressChange}
                                            className="mt-1 border-[#E5E7EB] text-xs"
                                            data-testid="input-state"
                                        />
                                    </div>
                                    <div>
                                        <Label htmlFor="pincode" className="text-xs uppercase tracking-wider text-charcoal font-semibold mb-1 block">Pincode *</Label>
                                        <Input
                                            id="pincode"
                                            name="pincode"
                                            value={shippingAddress.pincode}
                                            onChange={handleAddressChange}
                                            className="mt-1 border-[#E5E7EB] text-xs"
                                            placeholder="6-digit pincode"
                                            data-testid="input-pincode"
                                        />
                                    </div>
                                </div>

                                <button 
                                    onClick={handleProceedToPayment}
                                    className="btn-primary w-full mt-6"
                                    data-testid="proceed-payment-btn"
                                >
                                    Continue to Payment
                                </button>
                            </motion.div>
                        )}

                        {step === 2 && (
                            <motion.div
                                initial={{ opacity: 0, x: 15 }}
                                animate={{ opacity: 1, x: 0 }}
                                className="bg-white rounded-xl border border-[#E5E7EB] p-6 md:p-8 shadow-xs"
                            >
                                <h2 className="font-heading text-xl uppercase tracking-wider text-charcoal font-semibold mb-6 border-b border-[#E5E7EB] pb-3">Payment Method</h2>

                                {/* Shipping Address Summary (White Panel) */}
                                <div className="bg-white rounded-xl p-4 mb-6 border border-[#E5E7EB]">
                                    <div className="flex justify-between items-start text-xs">
                                        <div>
                                            <p className="font-semibold text-charcoal">{shippingAddress.fullName}</p>
                                            <p className="text-[#4B5563] mt-1 leading-relaxed">
                                                {shippingAddress.addressLine1}<br />
                                                {shippingAddress.addressLine2 && <>{shippingAddress.addressLine2}<br /></>}
                                                {shippingAddress.city}, {shippingAddress.state} - {shippingAddress.pincode}
                                            </p>
                                            <p className="text-[#4B5563] mt-1 font-medium">{shippingAddress.phone}</p>
                                        </div>
                                        <button 
                                            onClick={() => setStep(1)}
                                            className="text-xs text-rose hover:underline font-semibold"
                                        >
                                            Edit
                                        </button>
                                    </div>
                                </div>

                                {/* Payment Options */}
                                <div className="space-y-4">
                                    <div className="border border-rose rounded-md p-4 flex items-center gap-4 bg-[#FBF0EC]/50">
                                        <div className="w-9 h-9 rounded-full bg-rose/15 flex items-center justify-center text-rose">
                                            <CreditCard size={18} />
                                        </div>
                                        <div className="flex-1 text-xs">
                                            <p className="font-semibold text-charcoal">Razorpay Secure Gateway</p>
                                            <p className="text-[#4B5563]">Credit/Debit Cards, UPI, Net Banking, Wallets</p>
                                        </div>
                                        <div className="w-4 h-4 rounded-full border-2 border-rose flex items-center justify-center">
                                            <div className="w-2 h-2 rounded-full bg-rose"></div>
                                        </div>
                                    </div>
                                </div>

                                <div className="flex gap-4 mt-8">
                                    <button 
                                        onClick={() => setStep(1)}
                                        className="btn-secondary flex-1"
                                    >
                                        Back
                                    </button>
                                    <button 
                                        onClick={handlePayment}
                                        disabled={loading}
                                        className="btn-primary flex-1"
                                        data-testid="pay-now-btn"
                                    >
                                        {loading ? 'Processing...' : `Pay ${formatPrice(grandTotal)}`}
                                    </button>
                                </div>
                            </motion.div>
                        )}
                    </div>

                    {/* Order Summary (White Panel) */}
                    <div className="lg:col-span-1">
                        <div className="bg-white rounded-xl border border-[#E5E7EB] p-6 sticky top-24 shadow-xs">
                            <h3 className="font-heading text-lg uppercase tracking-wider text-charcoal font-semibold mb-4 border-b border-[#E5E7EB] pb-3">Order Summary</h3>

                            {/* Items */}
                            <div className="space-y-3 mb-4 max-h-64 overflow-y-auto">
                                {cart.items.map((item) => (
                                    <div key={item.id} className="flex gap-3 text-xs">
                                        <div className="w-14 h-16 bg-white rounded-sm overflow-hidden border border-[#E5E7EB] flex-shrink-0">
                                            <img 
                                                src={resolveImageUrl(item.product_image)}
                                                alt={item.product_name}
                                                className="w-full h-full object-cover"
                                            />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <p className="font-medium text-charcoal truncate">{item.product_name}</p>
                                            <p className="text-xs text-[#4B5563]">
                                                Size: {item.size} | Qty: {item.quantity}
                                            </p>
                                            <p className="text-xs font-semibold text-charcoal mt-0.5">
                                                {formatPrice(item.product_price * item.quantity)}
                                            </p>
                                        </div>
                                    </div>
                                ))}
                            </div>

                            <div className="border-t border-[#E5E7EB] pt-3 space-y-2 text-xs text-[#4B5563]">
                                <div className="flex justify-between">
                                    <span>Subtotal</span>
                                    <span className="text-charcoal font-medium">{formatPrice(cart.total)}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span>Shipping</span>
                                    <span className="text-charcoal font-medium">{shippingCost === 0 ? 'Free' : formatPrice(shippingCost)}</span>
                                </div>
                                <div className="flex justify-between font-heading text-lg text-charcoal font-bold pt-3 border-t border-[#E5E7EB]">
                                    <span>Total</span>
                                    <span>{formatPrice(grandTotal)}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default CheckoutPage;
